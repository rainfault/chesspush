use super::*;
use crate::{
    lichess::VerifiedIdentity,
    statistics::types::{EngineRun, PositionEvaluation},
    storage,
};
use serde_json::{Value, json};

fn fixture() -> (tempfile::TempDir, Connection, StoredGame) {
    let dir = tempfile::tempdir().unwrap();
    let conn = storage::open(&dir.path().join("db.sqlite3")).unwrap();
    let account = store::observe(
        &conn,
        &VerifiedIdentity {
            id: "me".into(),
            username: "Me".into(),
            generation: 1,
        },
        1000,
    )
    .unwrap();
    let payload = json!({"id":"test0001","createdAt":2000,"lastMoveAt":4000,"status":"mate","winner":"black",
        "speed":"blitz","variant":"standard","players":{"white":{"user":{"id":"me","name":"Me"}},"black":{"user":{"id":"other","name":"Other"}}},
        "clock":{"initial":180,"increment":2},"pgn":"[Result \"0-1\"]\n\n1. f3 e5 2. g4 Qh4# 0-1"});
    let game = chess::from_lichess(&payload, &account.id, "me").unwrap();
    store::save_game(&conn, &account.id, &game, &payload.to_string(), "eligible").unwrap();
    let game = game_review::owned_game(&conn, &game.id, Some(&account.id)).unwrap();
    (dir, conn, game)
}
fn attempt(source: &Source, mode: Mode, moves: &str) -> Attempt {
    serde_json::from_value(
        json!({"source":source,"mode":mode,"attempt_id":knowledge::new_id("a").unwrap(),
        "elapsed_ms":2345,"limit_seconds":30,"reveal":false,"assisted":false,
        "lines":[{"moves":moves,"prediction":if mode!=Mode::Move {Some("black")}else{None}}]}),
    )
    .unwrap()
}
fn summary(conn: &Connection) -> Value {
    serde_json::to_value(overview(conn, Filter::default()).unwrap()).unwrap()
}

#[test]
fn context_precedes_the_decision_and_rejects_changed_games_and_wrong_owners() {
    let (_d, c, g) = fixture();
    let source = Source::game(&g, 2);
    let prompt = serde_json::to_value(open(&c, &source, Mode::Move).unwrap()).unwrap();
    assert_eq!(prompt["fen"], g.replay.nodes[2].fen);
    assert!(prompt.get("played").is_none() && prompt.get("best").is_none());
    assert!(open(&c, &Source::game(&g, 4), Mode::Move).is_err());
    let mut wrong = g.clone();
    wrong.account_id = "other".into();
    assert!(open(&c, &Source::game(&wrong, 2), Mode::Move).is_err());
    c.execute(
        "UPDATE statistics_games SET movetext_revision=movetext_revision+1",
        [],
    )
    .unwrap();
    assert!(submit(&c, attempt(&source, Mode::Move, "e4"), || false).is_err());
    assert_eq!(summary(&c)["history"], json!([]));
}
#[test]
fn refutation_mate_and_independent_schedule_survive_reopen_and_retries() {
    let (d, c, g) = fixture();
    let s = Source::game(&g, 2);
    let mode = Mode::Refutation;
    let p = open(&c, &s, mode).unwrap();
    assert_eq!(p.challenge.as_deref(), Some("g4"));
    assert_eq!(p.side, "black");
    change(&c, &s, Change::Save { mode, saved: true }).unwrap();
    let mut req = attempt(&s, mode, "2...Qh4#");
    req.attempt_id = p.attempt_id.clone();
    let report = submit(&c, req, || false).unwrap();
    assert_eq!(report.verdict, "correct");
    assert!(report.due_ms > report.answered_ms);
    drop(c);
    let c = storage::open(&d.path().join("db.sqlite3")).unwrap();
    let mut retry = attempt(&s, mode, "a6");
    retry.attempt_id = p.attempt_id;
    assert_eq!(
        submit(&c, retry, || false).unwrap().answered_ms,
        report.answered_ms
    );
    assert_eq!(summary(&c)["history"].as_array().unwrap().len(), 1);
    let mut assisted = attempt(&s, mode, "Qh4#");
    assisted.assisted = true;
    let again = submit(&c, assisted, || false).unwrap();
    assert_eq!(again.verdict, "assisted");
    assert_eq!(again.due_ms, report.due_ms);
    let mut timed = attempt(&s, Mode::Move, "g4");
    timed.limit_seconds = 1;
    assert_eq!(submit(&c, timed, || false).unwrap().verdict, "timeout");
    assert_eq!(summary(&c)["items"][0]["attempts"], 2);
    assert!(!open(&c, &s, Mode::Calculation).unwrap().saved);
}
#[test]
fn incomplete_or_illegal_calculation_is_not_scored_and_no_engine_never_credits_pgn() {
    let (_d, c, g) = fixture();
    let s = Source::game(&g, 2);
    for invalid in ["g4", "g4 Qh4# a3", "g4 Qh5", "9g4 e4"] {
        assert!(submit(&c, attempt(&s, Mode::Calculation, invalid), || false).is_err());
    }
    assert!(submit(&c, attempt(&s, Mode::Move, "e4"), || true).is_err());
    assert_eq!(summary(&c)["history"], json!([]));
    assert_eq!(
        submit(&c, attempt(&s, Mode::Move, "g4"), || false)
            .unwrap()
            .verdict,
        "unknown"
    );
    let mut a = attempt(&s, Mode::Calculation, "g4 Qh4#");
    a.lines[0].prediction = Some("equal".into());
    assert_eq!(submit(&c, a, || false).unwrap().verdict, "wrong");
    let r = submit(&c, attempt(&s, Mode::Calculation, "2.g4 Qh4#"), || false).unwrap();
    assert_eq!(r.verdict, "unknown");
    assert_eq!(
        serde_json::to_value(r).unwrap()["lines"][0]["outcome"],
        "black"
    );
}
#[test]
fn one_loss_can_be_a_missed_opportunity_but_is_only_one_exercise_and_one_decision() {
    let (_d, c, g) = fixture();
    let eval = |uci: &str, wdl| PositionEvaluation {
        best_move: Some(uci.into()),
        wdl: Some(wdl),
        complete: true,
        ..Default::default()
    };
    let pair = |ply, best, played| MoveComparison {
        ply,
        best,
        played,
        method: "same_root_searchmoves".into(),
        complete: true,
    };
    let run = EngineRun {
        id: "r".into(),
        game_id: g.id.clone(),
        profile_id: "x".into(),
        confirmed_moves: vec![
            pair(2, eval("d7d5", [0, 0, 1000]), eval("e7e5", [0, 1000, 0])),
            pair(3, eval("e2e4", [0, 1000, 0]), eval("g2g4", [0, 0, 1000])),
        ],
        ..Default::default()
    };
    c.execute(
        "UPDATE statistics_engine_state SET identity_json='{\"profile_id\":\"x\"}'",
        [],
    )
    .unwrap();
    c.execute(
        "INSERT INTO statistics_analysis_runs VALUES('r',?1,?2,'x','succeeded',?3,1)",
        params![
            g.id,
            g.movetext_revision,
            serde_json::to_string(&run).unwrap()
        ],
    )
    .unwrap();
    let v = summary(&c);
    assert_eq!(v["suggestions"].as_array().unwrap().len(), 1);
    assert_eq!(v["suggestions"][0]["source"], json!(Source::game(&g, 2)));
    assert_eq!(
        (v["decisions"].as_u64(), v["missed"].as_u64()),
        (Some(1), Some(1))
    );
    assert_eq!(v["groups"]["opportunities"]["missed"], 1);
    assert!(
        v["groups"]
            .as_object()
            .unwrap()
            .keys()
            .all(|k| !k.starts_with("cause:"))
    );
    change(
        &c,
        &Source::game(&g, 2),
        Change::Cause {
            cause: "threat".into(),
        },
    )
    .unwrap();
    assert_eq!(summary(&c)["groups"]["cause:threat"]["missed"], 1);
    assert!(
        change(
            &c,
            &Source::game(&g, 1),
            Change::Cause {
                cause: "time".into()
            }
        )
        .is_err()
    );
    let filter = Filter {
        speed: Some("rapid".to_owned()),
        ..Default::default()
    };
    assert_eq!(
        serde_json::to_value(overview(&c, filter).unwrap()).unwrap()["games"],
        0
    );
}
