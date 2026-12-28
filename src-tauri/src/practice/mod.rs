//! Personal exercises reference an occurrence BEFORE a move or a versioned
//! document node. Never infer a solution from a played PGN continuation.
use crate::{
    chess_domain::OccurrenceRef,
    domain::AppError,
    game_review, knowledge,
    statistics::{
        chess, engine, store,
        types::{MoveComparison, StoredGame},
    },
};
use fsrs::{FSRS, MemoryState};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use shakmaty::{Color, Position};

mod calculation;
mod overview;
pub use calculation::{Attempt, Report};
pub use overview::{Filter, Overview, overview};
#[cfg(feature = "desktop")]
pub mod desktop;
#[cfg(test)]
mod tests;

fn error(message: impl ToString) -> AppError {
    AppError::new("practice", message)
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Source {
    Game {
        account_id: String,
        #[serde(flatten)]
        occurrence: OccurrenceRef,
    },
    Document {
        document_id: String,
        revision: i64,
        chapter_id: String,
        node_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        review: Option<ReviewLink>,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub struct ReviewLink {
    account_id: String,
    game_id: String,
    revision: i64,
}
impl Source {
    fn game(game: &StoredGame, ply: u32) -> Self {
        Self::Game {
            account_id: game.account_id.clone(),
            occurrence: OccurrenceRef {
                game_id: game.id.clone(),
                revision: game.movetext_revision,
                ply,
            },
        }
    }
    fn key(&self) -> Result<String, AppError> {
        Ok(serde_json::to_string(self)?)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Move,
    Calculation,
    Refutation,
}
impl Mode {
    fn key(self) -> &'static str {
        match self {
            Self::Move => "move",
            Self::Calculation => "calculation",
            Self::Refutation => "refutation",
        }
    }
}
fn profile(conn: &Connection) -> Result<Option<String>, AppError> {
    Ok(conn.query_row(
        "SELECT json_extract(identity_json,'$.profile_id') FROM statistics_engine_state WHERE id=1",
        [],
        |r| r.get(0),
    )?)
}
struct Context {
    initial: String,
    path: Vec<String>,
    fen: String,
    clock: Option<f64>,
    played: Option<String>,
    reference: Vec<String>,
    comparison: Option<MoveComparison>,
    run_id: Option<String>,
    challenge: Option<String>,
    personal: bool,
}
fn load_game(conn: &Connection, account: &str, at: &OccurrenceRef) -> Result<StoredGame, AppError> {
    let game = game_review::owned_game(conn, &at.game_id, Some(account))?;
    if game.movetext_revision != at.revision {
        return Err(error("Партия изменилась. Выберите позицию заново."));
    }
    Ok(game)
}
fn context(conn: &Connection, source: &Source, mode: Mode) -> Result<Context, AppError> {
    let ctx = match source {
        Source::Game {
            account_id,
            occurrence: at,
        } => {
            let game = load_game(conn, account_id, at)?;
            let index = at.ply as usize + usize::from(mode == Mode::Refutation);
            let node = game
                .replay
                .nodes
                .get(index)
                .ok_or_else(|| error("Позиция не найдена"))?;
            let next = game.replay.nodes.get(index + 1);
            let personal = if mode == Mode::Refutation {
                node.actor.as_ref()
            } else {
                next.and_then(|n| n.actor.as_ref())
            } == Some(&game.own_color);
            if mode == Mode::Refutation && !personal {
                return Err(error("Выберите собственный ход для опровержения"));
            }
            let run = match profile(conn)? {
                Some(key) => engine::get_run(conn, &game.id, Some(&key))?,
                None => None,
            };
            let comparison = run
                .as_ref()
                .and_then(|r| {
                    r.confirmed_moves.iter().find(|c| {
                        c.ply == node.ply + 1 && c.complete && c.method == "same_root_searchmoves"
                    })
                })
                .cloned();
            Context {
                initial: game.replay.initial_fen,
                path: game.replay.nodes[..=index]
                    .iter()
                    .filter_map(|n| n.uci.clone())
                    .collect(),
                fen: node.fen.clone(),
                clock: next.and_then(|n| n.remaining_before),
                played: next.and_then(|n| n.san.clone()),
                reference: vec![],
                comparison,
                run_id: run.map(|r| r.id),
                personal,
                challenge: if mode == Mode::Refutation {
                    node.san.clone()
                } else {
                    None
                },
            }
        }
        Source::Document {
            document_id,
            revision,
            chapter_id,
            node_id,
            review,
        } => {
            if mode == Mode::Refutation {
                return Err(error("Выберите ход из партии"));
            }
            let doc = knowledge::load(conn, document_id, None)?;
            if doc.revision != *revision {
                return Err(error(
                    "Документ изменён. Выберите позицию в актуальной версии.",
                ));
            }
            if doc.kind == "analysis" {
                let game = game_review::review_source(conn, document_id)?;
                if review.as_ref()
                    != Some(&ReviewLink {
                        account_id: game.account_id,
                        game_id: game.id,
                        revision: game.movetext_revision,
                    })
                {
                    return Err(error("Разбор не соответствует исходной партии"));
                }
            } else if review.is_some() || doc.kind != "study" {
                return Err(error("Выберите позицию в знаниях или разборе"));
            }
            let (nav, node) = knowledge::navigate_in(&doc, chapter_id, node_id)?;
            let reference = node
                .children
                .iter()
                .filter(|c| !c.nags.iter().any(|n| matches!(n, 2 | 4)))
                .filter_map(|c| c.san.clone())
                .collect();
            Context {
                initial: nav.initial_fen,
                path: nav.path_uci,
                fen: nav.fen,
                played: None,
                reference,
                clock: None,
                comparison: None,
                run_id: None,
                challenge: None,
                personal: false,
            }
        }
    };
    if chess::terminal_outcome(&ctx.fen).is_some() {
        return Err(error(
            "Позиция конечная. Выберите позицию до последнего хода.",
        ));
    }
    Ok(ctx)
}

#[derive(Serialize)]
pub struct Prompt {
    fen: String,
    side: &'static str,
    clock: Option<f64>,
    saved: bool,
    engine: bool,
    attempt_id: String,
    last_move: Option<String>,
    challenge: Option<String>,
    personal: bool,
}
pub fn open(conn: &Connection, source: &Source, mode: Mode) -> Result<Prompt, AppError> {
    let ctx = context(conn, source, mode)?;
    let saved = conn
        .query_row(
            "SELECT saved FROM practice_items WHERE source=?1 AND mode=?2",
            params![source.key()?, mode.key()],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(false);
    let side = if knowledge::position(&ctx.fen)?.turn() == Color::White {
        "white"
    } else {
        "black"
    };
    Ok(Prompt {
        fen: ctx.fen,
        side,
        clock: ctx.clock,
        saved,
        engine: profile(conn)?.is_some(),
        challenge: ctx.challenge,
        personal: ctx.personal,
        attempt_id: knowledge::new_id("attempt")?,
        last_move: ctx.path.last().cloned(),
    })
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Change {
    Save { mode: Mode, saved: bool },
    Cause { cause: String },
}
pub fn change(conn: &Connection, source: &Source, change: Change) -> Result<(), AppError> {
    let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let key = source.key()?;
    match change {
        Change::Save { mode, saved } => {
            if saved {
                context(&tx, source, mode)?;
            }
            tx.execute(
                "INSERT INTO practice_items(source,mode,saved,due_ms) VALUES(?1,?2,?3,?4)
              ON CONFLICT(source,mode) DO UPDATE SET saved=excluded.saved",
                params![key, mode.key(), saved, store::now_ms()],
            )?;
        }
        Change::Cause { cause } => {
            if !context(&tx, source, Mode::Move)?.personal {
                return Err(error("Выберите своё решение в партии"));
            }
            if cause.is_empty() {
                tx.execute("DELETE FROM practice_causes WHERE source=?1", [key])?;
            } else {
                if ![
                    "threat",
                    "candidate",
                    "reply",
                    "depth",
                    "evaluation",
                    "plan",
                    "memory",
                    "rush",
                    "time",
                    "other",
                ]
                .contains(&cause.as_str())
                {
                    return Err(error("Неизвестная причина"));
                }
                tx.execute("INSERT INTO practice_causes(source,cause) VALUES(?1,?2) ON CONFLICT(source) DO UPDATE SET cause=excluded.cause",params![key,cause])?;
            }
        }
    }
    tx.commit()?;
    Ok(())
}
fn cause(conn: &Connection, key: &str) -> Result<String, AppError> {
    Ok(conn
        .query_row(
            "SELECT cause FROM practice_causes WHERE source=?1",
            [key],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default())
}

const DAY: i64 = 86_400_000;
// Only a due, independently evaluated attempt advances memory. Extra
// practice remains visible in history without inflating the next interval.
fn record(conn: &Connection, req: &Attempt, mut report: Report) -> Result<Report, AppError> {
    let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let key = req.source.key()?;
    if let Some(existing) = previous(&tx, req)? {
        return Ok(existing);
    }
    context(&tx, &req.source, req.mode)?;
    let mode = req.mode.key();
    let now = store::now_ms();
    tx.execute(
        "INSERT OR IGNORE INTO practice_items(source,mode,due_ms) VALUES(?1,?2,?3)",
        params![key, mode, now],
    )?;
    let (due,last,stability,difficulty):(i64,Option<i64>,Option<f32>,Option<f32>)=tx.query_row(
        "SELECT due_ms,reviewed_ms,stability,difficulty FROM practice_items WHERE source=?1 AND mode=?2",
        params![key,mode],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
    let success = match report.verdict.as_str() {
        "correct" => Some(true),
        "wrong" | "assisted" | "timeout" => Some(false),
        _ => None,
    };
    report.due_ms = due;
    if due <= now
        && let Some(success) = success
    {
        let prev = stability
            .zip(difficulty)
            .map(|(stability, difficulty)| MemoryState {
                stability,
                difficulty,
            });
        let elapsed = (now.saturating_sub(last.unwrap_or(now)).max(0) / DAY) as u32;
        let choices = FSRS::default()
            .next_states(prev, 0.90, elapsed)
            .map_err(error)?;
        let next = if success { choices.good } else { choices.again };
        report.due_ms =
            now + (next.interval.clamp(1. / 1440., 36500.) as f64 * DAY as f64).round() as i64;
        tx.execute("UPDATE practice_items SET due_ms=?3,reviewed_ms=?4,stability=?5,difficulty=?6 WHERE source=?1 AND mode=?2",
            params![key,mode,report.due_ms,now,next.memory.stability,next.memory.difficulty])?;
    }
    report.cause = cause(&tx, &key)?;
    report.answered_ms = now;
    tx.execute(
        "INSERT INTO practice_attempts(id,source,mode,answered_ms,report) VALUES(?1,?2,?3,?4,?5)",
        params![
            req.attempt_id,
            key,
            mode,
            now,
            serde_json::to_string(&report)?
        ],
    )?;
    tx.commit()?;
    Ok(report)
}
fn previous(conn: &Connection, req: &Attempt) -> Result<Option<Report>, AppError> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT report FROM practice_attempts WHERE id=?1 AND source=?2 AND mode=?3",
            params![req.attempt_id, req.source.key()?, req.mode.key()],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.map(|s| serde_json::from_str(&s)).transpose()?)
}
pub fn submit(
    conn: &Connection,
    req: Attempt,
    cancel: impl Fn() -> bool,
) -> Result<Report, AppError> {
    if req.attempt_id.is_empty() || req.attempt_id.len() > 100 {
        return Err(error("Некорректная попытка"));
    }
    if let Some(existing) = previous(conn, &req)? {
        return Ok(existing);
    }
    let ctx = context(conn, &req.source, req.mode)?;
    let report = calculation::check(conn, &ctx, &req, &cancel)?;
    if cancel() {
        return Err(error("Проверка отменена"));
    }
    record(conn, &req, report)
}
