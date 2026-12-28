use super::*;
use crate::statistics::{
    metrics::{self, GameMetrics},
    query,
    types::DecisionEvent,
};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Deserialize, Default)]
pub struct Filter {
    pub account_id: Option<String>,
    pub speed: Option<String>,
    pub limit: Option<usize>,
    pub game_id: Option<String>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Example {
    source: Source,
    title: String,
    number: String,
    phase: String,
    control: String,
    clock: Option<f64>,
    spent: Option<f64>,
    loss: Option<f64>,
    kind: String,
    refutable: bool,
}
fn example(game: &StoredGame, d: &DecisionEvent, kind: &str) -> Example {
    let before = &game.replay.nodes[d.ply as usize - 1];
    Example {
        source: Source::game(game, d.ply - 1),
        title: format!("{} — {}", game.white.name, game.black.name),
        number: format!(
            "{}{}",
            before.absolute_ply / 2 + 1,
            if d.actor == "white" { "." } else { "…" }
        ),
        phase: game.replay.nodes[d.ply as usize].phase.clone(),
        control: query::control(game),
        clock: d.clock_seconds,
        spent: d.spent_seconds,
        loss: d.loss_q,
        kind: kind.to_owned(),
        refutable: d.loss_q.is_some_and(|q| q >= 10.)
            && game.replay.nodes[d.ply as usize].legal_moves > 0,
    }
}
#[derive(Serialize, Default)]
pub struct Bucket {
    total: usize,
    missed: usize,
    examples: Vec<Example>,
}
impl Bucket {
    fn add(&mut self, miss: bool, e: &Example) {
        self.total += 1;
        if miss {
            self.missed += 1;
            if self.examples.len() < 30 {
                self.examples.push(e.clone());
            }
        }
    }
}
#[derive(Serialize)]
pub struct Item {
    source: Source,
    mode: String,
    saved: bool,
    due_ms: i64,
    title: String,
    attempts: i64,
    available: bool,
}
#[derive(Serialize)]
pub struct Log {
    source: Source,
    mode: String,
    report: Report,
}
#[derive(Default, Serialize)]
pub struct Overview {
    accounts: Vec<store::AccountObservation>,
    account_id: Option<String>,
    engine: bool,
    games: usize,
    analysed: usize,
    decisions: usize,
    missed: usize,
    suggestions: Vec<Example>,
    groups: BTreeMap<String, Bucket>,
    items: Vec<Item>,
    history: Vec<Log>,
}

fn candidates(game: &StoredGame, m: &GameMetrics) -> Vec<Example> {
    let mut result = vec![];
    // Separate events can refer to the same decision. Prefer consequential
    // losses, then misses and successful uses of an opponent's mistake.
    let mut events = m
        .events
        .iter()
        .filter(|d| {
            matches!(
                d.kind.as_str(),
                "significant" | "opportunity_missed" | "opportunity_used"
            ) && d.actor == game.own_color
                && d.loss_q.is_some()
                && d.ply > 0
                && game
                    .replay
                    .nodes
                    .get(d.ply as usize - 1)
                    .is_some_and(|p| p.legal_moves > 1)
        })
        .collect::<Vec<_>>();
    events.sort_by(|a, b| {
        b.loss_q
            .unwrap()
            .total_cmp(&a.loss_q.unwrap())
            .then(a.ply.cmp(&b.ply))
    });
    let mut keys = HashSet::new();
    let mut plies = vec![];
    for e in events {
        let key = &game.replay.nodes[e.ply as usize - 1].position_key;
        if plies.iter().any(|&p| e.ply.abs_diff(p) <= 2) || !keys.insert(key) {
            continue;
        }
        let kind = m
            .events
            .iter()
            .find(|d| d.ply == e.ply && d.kind.starts_with("opportunity_"))
            .map_or(e.kind.as_str(), |d| d.kind.as_str());
        result.push(example(game, e, kind));
        plies.push(e.ply);
        if result.len() == 3 {
            break;
        }
    }
    result
}

#[derive(Default)]
struct Repeats {
    games: HashSet<String>,
    examples: Vec<Example>,
}

impl Overview {
    fn add_game(
        &mut self,
        g: &StoredGame,
        m: &GameMetrics,
        repeats: &mut HashMap<String, Repeats>,
    ) {
        self.analysed += 1;
        self.suggestions.extend(candidates(g, m));
        let mut previous = None;
        for d in m
            .decisions
            .iter()
            .filter(|e| e.loss_q.is_some() && e.ply > 0)
        {
            let miss = d.kind == "significant";
            let e = example(g, d, &d.kind);
            self.decisions += 1;
            self.missed += usize::from(miss);
            let mut add = |key: &str| {
                self.groups
                    .entry(key.to_string())
                    .or_default()
                    .add(miss, &e)
            };
            add(&e.phase);
            add(&format!("control:{}", e.control));
            if let Some(clock) = d.clock_seconds {
                if clock <= 10. {
                    add("low_clock");
                }
                if clock >= 60. && d.spent_seconds.is_some_and(|s| s <= 3.) {
                    add("fast");
                }
            }
            if previous == Some(d.ply) {
                add("after_error");
            }
            previous = miss.then_some(d.ply + 2);
            if m.advantage_decisions.iter().any(|a| a.ply == d.ply) {
                add("conversion");
            }
            if m.defensive_decisions.iter().any(|a| a.ply == d.ply) {
                add("defense");
            }
            if miss {
                let repeat = repeats
                    .entry(g.replay.nodes[d.ply as usize - 1].position_key.clone())
                    .or_default();
                repeat.games.insert(g.id.clone());
                repeat.examples.push(e);
            }
        }
        for d in m
            .events
            .iter()
            .filter(|e| matches!(e.kind.as_str(), "opportunity_missed" | "opportunity_used"))
        {
            self.groups
                .entry("opportunities".into())
                .or_default()
                .add(d.kind == "opportunity_missed", &example(g, d, &d.kind));
        }
    }
    fn library(&mut self, conn: &Connection) -> Result<(), AppError> {
        // Document exercises belong to the local knowledge library. Game
        // exercises are scoped to the selected account, regardless of age.
        let mut stmt=conn.prepare("SELECT i.source,i.mode,i.saved,i.due_ms,
           (SELECT count(*) FROM practice_attempts a WHERE a.source=i.source AND a.mode=i.mode),
           coalesce(d.title,json_extract(g.data,'$.white.name')||' — '||json_extract(g.data,'$.black.name'),'Источник удалён'),
           coalesce(d.revision,g.movetext_revision,0)=json_extract(i.source,'$.revision')
           AND (json_extract(i.source,'$.review') IS NULL OR coalesce(g.movetext_revision,0)=json_extract(i.source,'$.review.revision'))
           FROM practice_items i LEFT JOIN knowledge_documents d ON d.id=json_extract(i.source,'$.document_id')
           LEFT JOIN statistics_games g ON g.id=coalesce(json_extract(i.source,'$.game_id'),json_extract(i.source,'$.review.game_id'))
           WHERE i.saved=1 AND coalesce(json_extract(i.source,'$.account_id'),json_extract(i.source,'$.review.account_id'),?1) IS ?1
           ORDER BY i.due_ms,i.source,i.mode")?;
        let mut rows = stmt.query([&self.account_id])?;
        while let Some(row) = rows.next()? {
            self.items.push(Item {
                source: serde_json::from_str(&row.get::<_, String>(0)?)?,
                mode: row.get(1)?,
                saved: row.get(2)?,
                due_ms: row.get(3)?,
                attempts: row.get(4)?,
                title: row.get(5)?,
                available: row.get(6)?,
            });
        }
        let mut stmt=conn.prepare("SELECT a.source,a.mode,a.report,coalesce(c.cause,'')
             FROM practice_attempts a LEFT JOIN practice_causes c ON c.source=a.source
             WHERE coalesce(json_extract(a.source,'$.account_id'),json_extract(a.source,'$.review.account_id'),?1) IS ?1
             ORDER BY a.answered_ms DESC,a.rowid DESC LIMIT 100")?;
        let mut rows = stmt.query([&self.account_id])?;
        while let Some(row) = rows.next()? {
            let mut report: Report = serde_json::from_str(&row.get::<_, String>(2)?)?;
            report.cause = row.get(3)?;
            self.history.push(Log {
                source: serde_json::from_str(&row.get::<_, String>(0)?)?,
                mode: row.get(1)?,
                report,
            });
        }
        Ok(())
    }
}
pub fn overview(conn: &Connection, filter: Filter) -> Result<Overview, AppError> {
    let tx = conn.unchecked_transaction()?;
    let account_id = game_review::selected_account(&tx, filter.account_id.as_deref())?;
    let profile = profile(&tx)?;
    let mut out = Overview {
        accounts: store::accounts(&tx)?,
        account_id,
        engine: profile.is_some(),
        ..Default::default()
    };
    let single = filter.game_id.is_some();
    let mut repeats = HashMap::new();
    if let Some(account) = out.account_id.clone() {
        let mut causes = HashMap::<String, Vec<(OccurrenceRef, String)>>::new();
        if !single {
            let mut stmt=tx.prepare("SELECT source,cause FROM practice_causes WHERE json_extract(source,'$.account_id')=?1 ORDER BY rowid DESC")?;
            let mut rows = stmt.query([&account])?;
            while let Some(row) = rows.next()? {
                if let Source::Game { occurrence, .. } =
                    serde_json::from_str::<Source>(&row.get::<_, String>(0)?)?
                {
                    causes
                        .entry(occurrence.game_id.clone())
                        .or_default()
                        .push((occurrence, row.get(1)?));
                }
            }
        }
        let ids = if let Some(id) = filter.game_id {
            vec![id]
        } else {
            let mut stmt=tx.prepare("SELECT g.id FROM statistics_games g JOIN statistics_account_games a ON a.game_id=g.game_id
                WHERE a.account_id=?1 AND a.user_color IN ('white','black') AND a.eligibility='eligible'
                AND json_extract(g.data,'$.variant')='standard' AND json_extract(g.data,'$.result') IN ('1-0','0-1','1/2-1/2')
                AND json_extract(g.data,'$.status') NOT IN ('created','started')
                AND (?2 IS NULL OR json_extract(g.data,'$.speed')=?2)
                ORDER BY json_extract(g.data,'$.started_at_ms') DESC,g.id DESC LIMIT ?3")?;
            stmt.query_map(
                params![
                    account,
                    filter.speed,
                    filter.limit.unwrap_or(50).clamp(1, 500)
                ],
                |r| r.get::<_, String>(0),
            )?
            .collect::<Result<Vec<_>, _>>()?
        };
        out.games = ids.len();
        for id in ids {
            let run = match &profile {
                Some(profile) => engine::get_run(&tx, &id, Some(profile))?,
                None => None,
            };
            let labels = causes.remove(&id).unwrap_or_default();
            if run.is_none() && labels.is_empty() && !single {
                continue;
            }
            let game = game_review::owned_game(&tx, &id, Some(&account))?;
            let metrics = metrics::game_metrics(&game, run.as_ref());
            if run.is_some() {
                out.add_game(&game, &metrics, &mut repeats);
            }
            for (at, label) in labels {
                if at.revision != game.movetext_revision {
                    continue;
                }
                let Some(n) = game.replay.nodes.get(at.ply as usize + 1) else {
                    continue;
                };
                if n.actor.as_ref() != Some(&game.own_color) {
                    continue;
                }
                let observed = DecisionEvent {
                    ply: n.ply,
                    actor: game.own_color.clone(),
                    spent_seconds: n.spent_seconds,
                    clock_seconds: n.remaining_before,
                    ..Default::default()
                };
                let decision = metrics
                    .decisions
                    .iter()
                    .find(|d| d.ply == n.ply)
                    .unwrap_or(&observed);
                out.groups
                    .entry(format!("cause:{label}"))
                    .or_default()
                    .add(true, &example(&game, decision, &label));
            }
        }
    }
    let mut repeated = repeats
        .into_iter()
        .filter(|(_, r)| r.games.len() > 1)
        .collect::<Vec<_>>();
    repeated.sort_by(|a, b| b.1.games.len().cmp(&a.1.games.len()).then(a.0.cmp(&b.0)));
    for (_, r) in repeated {
        for e in r.examples {
            out.groups
                .entry("repeated".into())
                .or_default()
                .add(true, &e);
        }
    }
    if !single {
        out.library(&tx)?;
    }
    Ok(out)
}
