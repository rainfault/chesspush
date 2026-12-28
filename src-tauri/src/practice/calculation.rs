use super::*;
use crate::statistics::{metrics, types::PositionEvaluation};
use shakmaty::{
    CastlingMode, Chess, EnPassantMode,
    fen::Fen,
    san::{San, SanPlus},
    uci::UciMove,
};

#[derive(Debug, Deserialize)]
pub struct Attempt {
    pub source: Source,
    pub mode: Mode,
    pub attempt_id: String,
    pub lines: Vec<Input>,
    pub elapsed_ms: i64,
    pub limit_seconds: u32,
    pub reveal: bool,
    pub assisted: bool,
    #[serde(default)]
    pub blind: bool,
}
#[derive(Debug, Deserialize)]
pub struct Input {
    pub moves: String,
    pub prediction: Option<String>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Report {
    pub verdict: String,
    pub answered_ms: i64,
    pub due_ms: i64,
    pub cause: String,
    elapsed_ms: i64,
    limit_seconds: u32,
    assisted: bool,
    blind: bool,
    challenge: Option<String>,
    played: Option<String>,
    played_loss: Option<f64>,
    played_reply: Vec<String>,
    reference: Vec<String>,
    best: Vec<String>,
    profile_id: Option<String>,
    run_id: Option<String>,
    engine_error: Option<String>,
    lines: Vec<Line>,
}
#[derive(Serialize, Deserialize, Debug)]
struct Line {
    steps: Vec<Step>,
    prediction: Option<String>,
    outcome: Option<String>,
    evaluation: Option<String>,
}
#[derive(Serialize, Deserialize, Debug)]
struct Step {
    uci: String,
    san: String,
    best: Option<String>,
    loss: Option<f64>,
    correct: Option<bool>,
    reply: Vec<String>,
}
struct Move {
    uci: String,
    san: String,
    after: Chess,
}

fn parse(pos: &Chess, token: &str) -> Option<Move> {
    let mv = token
        .parse::<UciMove>()
        .ok()
        .and_then(|u| u.to_move(pos).ok())
        .or_else(|| {
            token
                .replace('0', "O")
                .parse::<San>()
                .ok()?
                .to_move(pos)
                .ok()
        })?;
    let mut after = pos.clone();
    after.play_unchecked(mv);
    Some(Move {
        uci: UciMove::from_move(mv, CastlingMode::Standard).to_string(),
        san: SanPlus::from_move(pos.clone(), mv).to_string(),
        after,
    })
}
fn parse_line(fen: &str, input: &Input, mode: Mode) -> Result<Vec<Move>, AppError> {
    if input.moves.len() > 512
        || !matches!(
            input.prediction.as_deref(),
            None | Some("white" | "black" | "equal")
        )
    {
        return Err(error("Проверьте запись варианта и оценку"));
    }
    let mut pos = knowledge::position(fen)?;
    let mut moves = vec![];
    for word in input.moves.split_whitespace() {
        let rest = word.trim_start_matches(|c: char| c.is_ascii_digit());
        let token = if rest.starts_with(['.', '…']) {
            rest.trim_start_matches(['.', '…'])
        } else {
            word
        };
        if token.is_empty() {
            continue;
        }
        if moves.len() >= 16 {
            return Err(error("В одном варианте допустимо до 16 полуходов"));
        }
        let mv = parse(&pos, token).ok_or_else(|| {
            error(format!(
                "Недопустимый ход: {token} (полуход {})",
                moves.len() + 1
            ))
        })?;
        pos = mv.after.clone();
        moves.push(mv);
    }
    if moves.is_empty() || (mode == Mode::Move && moves.len() != 1) {
        return Err(error("Укажите ход"));
    }
    if mode == Mode::Calculation && moves.len() < 2 && !pos.is_game_over() {
        return Err(error("Укажите ответ соперника"));
    }
    if mode != Mode::Move && input.prediction.is_none() {
        return Err(error("Оцените итоговую позицию"));
    }
    Ok(moves)
}
fn san_line(pos: &Chess, pv: &[String]) -> Vec<String> {
    let mut cursor = pos.clone();
    pv.iter()
        .take(10)
        .map_while(|uci| {
            let m = parse(&cursor, uci)?;
            cursor = m.after;
            Some(m.san)
        })
        .collect()
}
fn pv(eval: &PositionEvaluation) -> &[String] {
    if eval.pv.first() == eval.best_move.as_ref() {
        &eval.pv
    } else {
        eval.best_move.as_slice()
    }
}
fn usable(eval: &PositionEvaluation) -> bool {
    eval.complete && eval.bound.is_none()
}

// Compare from the SAME root, always from the side making this move
// (including the opponent's replies). A different PV is not a refutation.
fn grade(
    best: &PositionEvaluation,
    played: &PositionEvaluation,
    turn: Color,
) -> (Option<bool>, Option<f64>) {
    if !usable(best) || !usable(played) {
        return (None, None);
    }
    let color = if turn == Color::White {
        "white"
    } else {
        "black"
    };
    let sign = if turn == Color::White { 1 } else { -1 };
    let delta = metrics::eval_q(best, color)
        .zip(metrics::eval_q(played, color))
        .map(|(a, b)| metrics::q_delta(a, b));
    let cp = best
        .cp
        .zip(played.cp)
        .map(|(a, b)| i64::from(sign) * (i64::from(a) - i64::from(b)));
    if delta.is_some_and(|d| d < -0.02) || cp.is_some_and(|d| d < -15) {
        return (None, None);
    }
    let loss = delta.map(|d| d.max(0.) * 100.);
    let mate = |e: &PositionEvaluation| e.mate.map(|n| i64::from(sign) * i64::from(n));
    if mate(played).is_some_and(|m| m < 0 && mate(best).is_none_or(|b| b >= 0 || m > b)) {
        return (Some(false), loss);
    }
    if mate(best).is_some_and(|m| m > 0) && mate(played).is_none_or(|m| m <= 0) {
        return (
            if loss.is_some_and(|d| d > 2.) {
                Some(false)
            } else {
                None
            },
            loss,
        );
    }
    if best.best_move == played.best_move && best.best_move.is_some() {
        return (Some(true), loss);
    }
    (loss.map(|d| d <= 2. && cp.is_none_or(|c| c <= 60)), loss)
}
fn final_score(eval: &PositionEvaluation) -> (Option<String>, Option<String>) {
    if !usable(eval) {
        return (None, None);
    }
    if let Some(v) = &eval.terminal_outcome {
        return (
            Some(if v == "draw" {
                "equal".into()
            } else {
                v.clone()
            }),
            Some(
                match v.as_str() {
                    "white" => "1–0",
                    "black" => "0–1",
                    _ => "½–½",
                }
                .into(),
            ),
        );
    }
    if let Some(m) = eval.mate {
        return (
            Some(if m > 0 { "white" } else { "black" }.into()),
            Some(format!("#{m}")),
        );
    }
    if let Some(c) = eval.cp {
        return (
            Some(
                if c > 70 {
                    "white"
                } else if c < -70 {
                    "black"
                } else {
                    "equal"
                }
                .into(),
            ),
            Some(format!("{:+.2}", c as f64 / 100.)),
        );
    }
    (None, None)
}
fn fen_of(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Always).to_string()
}

pub(super) fn check(
    conn: &Connection,
    ctx: &Context,
    req: &Attempt,
    cancel: &impl Fn() -> bool,
) -> Result<Report, AppError> {
    if !(0..=86_400_000).contains(&req.elapsed_ms)
        || req.limit_seconds > 3600
        || req.lines.len() > 3
        || (!req.reveal
            && (req.lines.is_empty() || (req.mode == Mode::Move && req.lines.len() != 1)))
    {
        return Err(error("Проверьте время и число вариантов"));
    }
    let parsed = req
        .lines
        .iter()
        .map(|l| parse_line(&ctx.fen, l, req.mode))
        .collect::<Result<Vec<_>, _>>()?;
    if parsed.iter().map(Vec::len).sum::<usize>() > 24 {
        return Err(error("Допустимо до 24 полуходов за попытку"));
    }
    let root = knowledge::position(&ctx.fen)?;
    let mut report = Report {
        elapsed_ms: req.elapsed_ms,
        limit_seconds: req.limit_seconds,
        played: ctx.played.clone(),
        reference: ctx.reference.clone(),
        run_id: ctx.run_id.clone(),
        assisted: req.reveal || req.assisted,
        blind: req.blind,
        challenge: ctx.challenge.clone(),
        ..Default::default()
    };
    let mut engine = if profile(conn)?.is_some() {
        match engine::InteractiveSearch::new(conn, true) {
            Ok(s) => {
                report.profile_id = Some(s.identity.profile_id.clone());
                Some(s)
            }
            Err(e) => {
                report.engine_error = Some(e.message);
                None
            }
        }
    } else {
        None
    };
    let mut evaluate = |path: &[String],
                        fen: &str,
                        restriction: Option<&str>|
     -> Result<Option<PositionEvaluation>, AppError> {
        if cancel() {
            return Err(error("Проверка отменена"));
        }
        let Some(e) = engine.as_mut() else {
            return Ok(None);
        };
        match e.evaluate(conn, &ctx.initial, path, fen, restriction, cancel) {
            Ok(eval) => Ok(Some(eval)),
            Err(err) if cancel() => Err(err),
            Err(err) => {
                report.engine_error = Some(err.message);
                engine = None;
                Ok(None)
            }
        }
    };
    let stored = ctx.comparison.as_ref();
    // Prefer the completed game analysis for both moves it actually examined.
    // New candidates require a fresh pair of searches at the interactive budget.
    let known = |uci: &str| {
        stored.and_then(|c| {
            if c.best.best_move.as_deref() == Some(uci) {
                Some((&c.best, &c.best))
            } else if c.played.best_move.as_deref() == Some(uci) {
                Some((&c.best, &c.played))
            } else {
                None
            }
        })
    };
    let root_eval = if stored.is_none() || parsed.iter().any(|line| known(&line[0].uci).is_none()) {
        evaluate(&ctx.path, &ctx.fen, None)?
    } else {
        None
    };
    if let Some(c) = stored {
        report.played_loss = grade(&c.best, &c.played, root.turn()).1;
        report.played_reply = san_line(&root, pv(&c.played)).into_iter().skip(1).collect();
    }
    if let Some(best) = stored
        .map(|c| &c.best)
        .or(root_eval.as_ref())
        .filter(|e| usable(e))
    {
        report.best = san_line(&root, pv(best));
    }
    for (line, input) in parsed.iter().zip(&req.lines) {
        let mut path = ctx.path.clone();
        let mut pos = root.clone();
        let mut steps = vec![];
        for (index, mv) in line.iter().enumerate() {
            let fen = fen_of(&pos);
            let pair = if index == 0 { known(&mv.uci) } else { None };
            let best = if let Some((best, _)) = pair {
                Some(best.clone())
            } else if index == 0 {
                root_eval.clone()
            } else {
                evaluate(&path, &fen, None)?
            };
            let mut step = Step {
                uci: mv.uci.clone(),
                san: mv.san.clone(),
                correct: None,
                best: None,
                loss: None,
                reply: vec![],
            };
            if let Some(best) = best.as_ref().filter(|b| usable(b)) {
                step.best = best
                    .best_move
                    .as_ref()
                    .and_then(|u| parse(&pos, u))
                    .map(|m| m.san);
                let played = if let Some((_, played)) = pair {
                    Some(played.clone())
                } else if best.best_move.as_ref() == Some(&mv.uci) {
                    Some(best.clone())
                } else {
                    evaluate(&path, &fen, Some(&mv.uci))?
                };
                if let Some(played) = played.filter(usable) {
                    (step.correct, step.loss) = grade(best, &played, pos.turn());
                    step.reply = san_line(&mv.after, pv(&played).get(1..).unwrap_or_default());
                }
            }
            if mv.after.is_checkmate() {
                step.correct = Some(true);
            }
            steps.push(step);
            path.push(mv.uci.clone());
            pos = mv.after.clone();
        }
        let fen = fen_of(&pos);
        let (outcome, evaluation) = if let Some(outcome) = chess::terminal_outcome(&fen) {
            final_score(&PositionEvaluation {
                terminal_outcome: Some(outcome),
                complete: true,
                ..Default::default()
            })
        } else if req.mode != Mode::Move
            && let Some(e) = evaluate(&path, &fen, None)?
        {
            final_score(&e)
        } else {
            (None, None)
        };
        report.lines.push(Line {
            steps,
            prediction: input.prediction.clone(),
            outcome,
            evaluation,
        });
    }
    // Additional candidate lines are comparisons; only the chosen main
    // continuation counts. A failed reply is not a successful calculation.
    report.verdict =
        if req.limit_seconds > 0 && req.elapsed_ms >= req.limit_seconds as i64 * 1000 {
            "timeout"
        } else if report.assisted {
            "assisted"
        } else if let Some(line) = report.lines.first() {
            if line.steps.iter().any(|s| s.correct == Some(false))
                || matches!((&line.prediction,&line.outcome),(Some(a),Some(b)) if a!=b)
            {
                "wrong"
            } else if line.steps.iter().any(|s| s.correct.is_none())
                || (line.prediction.is_some() && line.outcome.is_none())
            {
                "unknown"
            } else {
                "correct"
            }
        } else {
            "unknown"
        }
        .into();
    Ok(report)
}

#[cfg(feature = "desktop")]
pub fn hint(
    conn: &Connection,
    source: &Source,
    mode: Mode,
    cancel: impl Fn() -> bool,
) -> Result<String, AppError> {
    let ctx = context(conn, source, mode)?;
    let best = if let Some(c) = ctx.comparison.filter(|c| usable(&c.best)) {
        c.best
    } else {
        engine::InteractiveSearch::new(conn, true)?.evaluate(
            conn,
            &ctx.initial,
            &ctx.path,
            &ctx.fen,
            None,
            cancel,
        )?
    };
    let pos = knowledge::position(&ctx.fen)?;
    best.best_move
        .as_deref()
        .filter(|_| usable(&best))
        .and_then(|u| parse(&pos, u))
        .map(|m| m.uci[..2].to_string())
        .ok_or_else(|| error("Нет подтверждённой подсказки"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn black_reply_comparison_flips_pov_and_rejects_unstable_evidence() {
        let eval = |uci: &str, cp, wdl| PositionEvaluation {
            complete: true,
            cp: Some(cp),
            wdl: Some(wdl),
            best_move: Some(uci.into()),
            ..Default::default()
        };
        let best = eval("g8f6", -35, [0, 900, 100]);
        let similar = eval("b8c6", -32, [0, 920, 80]);
        let losing = eval("f7f6", 400, [980, 20, 0]);
        assert_eq!(grade(&best, &similar, Color::Black), (Some(true), Some(1.)));
        assert_eq!(grade(&best, &losing, Color::Black).0, Some(false));
        assert_eq!(grade(&losing, &best, Color::Black), (None, None));
        let bound = PositionEvaluation {
            bound: Some("upperbound".into()),
            ..similar
        };
        assert_eq!(grade(&best, &bound, Color::Black), (None, None));
    }
}
