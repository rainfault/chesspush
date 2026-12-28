//! A forecast is a pair of node IDs in the existing analysis chapter. It is
//! independent of the evaluation of the position actually reached in the game.
use super::*;
use crate::statistics::{engine_metrics, types::PositionEvaluation};
use std::collections::BTreeSet;

#[derive(Debug, Default, Serialize, Deserialize)]
struct Studio {
    entries: BTreeMap<String, Entry>,
    conclusion: String,
    generated: BTreeSet<String>,
}
#[derive(Debug, Default, Serialize, Deserialize)]
struct Entry {
    grade: Option<String>,
    critical: bool,
    point: Option<i32>,
    tags: Vec<String>,
    lines: Vec<Forecast>,
}
#[derive(Debug, Serialize, Deserialize)]
struct Forecast {
    end_id: String,
    guess: i32,
}
fn state(doc: &KnowledgeDocument) -> Result<Studio, AppError> {
    Ok(doc
        .metadata
        .get("studio")
        .cloned()
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_default())
}
pub(super) fn tags(doc: &KnowledgeDocument, id: &str) -> Result<Vec<String>, AppError> {
    Ok(state(doc)?.entries.remove(id).unwrap_or_default().tags)
}
fn check_source(game: &StoredGame, doc: &KnowledgeDocument) -> Result<Vec<SourceNode>, AppError> {
    let nodes = source_nodes(game, doc);
    if nodes.len() != game.replay.nodes.len() || nodes.is_empty() {
        return Err(error("Сыгранные ходы партии нельзя удалить из разбора"));
    }
    Ok(nodes)
}
pub(crate) fn validate_tree(conn: &Connection, doc: &KnowledgeDocument) -> Result<(), AppError> {
    if !doc.metadata.contains_key("game_review") {
        return Ok(());
    }
    let game = review_source(conn, &doc.id)?;
    check_source(&game, doc)?;
    let root = &source_chapter(doc).unwrap().root;
    for entry in state(doc)?.entries.values() {
        for line in &entry.lines {
            if find_node(root, &line.end_id).is_none() {
                return Err(error("Сначала удали прогноз в критической позиции"));
            }
        }
    }
    Ok(())
}
pub(super) fn complete(game: &StoredGame, doc: &KnowledgeDocument) -> Result<(), AppError> {
    let nodes = check_source(game, doc)?;
    let s = state(doc)?;
    if nodes.len() < 2
        || nodes.iter().skip(1).any(|n| {
            s.entries
                .get(&n.node_id)
                .and_then(|e| e.grade.as_ref())
                .is_none()
        })
    {
        return Err(error("Сначала оцени все ходы белых и чёрных"));
    }
    Ok(())
}
pub(super) fn unlocked(conn: &Connection, doc: &KnowledgeDocument) -> Result<StoredGame, AppError> {
    let game = review_source(conn, &doc.id)?;
    complete(&game, doc)?;
    if !conn.query_row(
        "SELECT reviewed FROM game_review_documents WHERE document_id=?1",
        [&doc.id],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(error("Сначала заверши самостоятельный разбор"));
    }
    Ok(game)
}

#[derive(Deserialize)]
pub struct Change {
    pub document_id: String,
    pub expected_revision: i64,
    pub node_id: String,
    pub action: Action,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    Grade {
        value: Option<String>,
    },
    Point {
        cp: Option<i32>,
    },
    Critical {
        value: bool,
    },
    Line {
        previous: Option<String>,
        moves: Vec<String>,
        guess: i32,
    },
    Remove {
        end_id: String,
    },
    Tags {
        game: bool,
        tags: Vec<String>,
    },
    Comment {
        text: String,
    },
    Shapes {
        shapes: Vec<knowledge::Shape>,
    },
    Conclusion {
        text: String,
    },
}
fn check_score(cp: i32) -> Result<(), AppError> {
    if !(-600..=600).contains(&cp) {
        return Err(error("Оценка вне шкалы"));
    }
    Ok(())
}
// Never prune an imported move, an annotation, or the prefix of another line.
fn prune(node: &mut VariationNode, generated: &mut BTreeSet<String>, keep: &BTreeSet<String>) {
    node.children.retain_mut(|child| {
        prune(child, generated, keep);
        !child.children.is_empty()
            || !child.comments.is_empty()
            || !child.starting_comments.is_empty()
            || !child.nags.is_empty()
            || !child.shapes.is_empty()
            || keep.contains(&child.id)
            || !generated.remove(&child.id)
    });
}
pub fn edit(conn: &Connection, change: Change) -> Result<KnowledgeDocument, AppError> {
    let tx = rusqlite::Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut doc = knowledge::load(&tx, &change.document_id, None)?;
    if doc.revision != change.expected_revision {
        return Err(AppError::new(
            "conflict",
            "Разбор изменился. Открой партию заново.",
        ));
    }
    let game = review_source(&tx, &doc.id)?;
    let nodes = check_source(&game, &doc)?;
    let source = nodes
        .iter()
        .find(|n| n.node_id == change.node_id)
        .ok_or_else(|| error("Позиция не из сыгранной партии"))?;
    let mut s = state(&doc)?;
    let root = &mut doc
        .chapters
        .iter_mut()
        .find(|c| c.id == source.chapter_id)
        .unwrap()
        .root;
    let path = knowledge::node_path(root, &source.node_id)?;
    let node = knowledge::at_mut(root, &path);
    let entry = s.entries.entry(source.node_id.clone()).or_default();
    let regrade = matches!(
        change.action,
        Action::Grade { .. }
            | Action::Point { .. }
            | Action::Critical { .. }
            | Action::Line { .. }
            | Action::Remove { .. }
    );
    let cleanup = matches!(
        change.action,
        Action::Remove { .. }
            | Action::Line {
                previous: Some(_),
                ..
            }
    );
    match change.action {
        Action::Grade { value } => {
            if source.ply == 0 {
                return Err(error("Выбери ход"));
            }
            let nag = match value.as_deref() {
                None | Some("ok") => None,
                Some("!") => Some(1),
                Some("?") => Some(2),
                Some("!!") => Some(3),
                Some("??") => Some(4),
                Some("!?") => Some(5),
                Some("?!") => Some(6),
                _ => return Err(error("Неизвестная оценка хода")),
            };
            node.nags.retain(|n| !(1..=6).contains(n));
            node.nags.extend(nag);
            entry.grade = value;
        }
        Action::Point { cp } => {
            if let Some(v) = cp {
                check_score(v)?;
            }
            entry.point = cp;
        }
        Action::Critical { value } => entry.critical = value,
        Action::Line {
            previous,
            moves,
            guess,
        } => {
            check_score(guess)?;
            if moves.is_empty()
                || moves.len() + path.len() > 512
                || source.ply as usize + 1 >= nodes.len()
            {
                return Err(error("Проверь длину варианта и исходную позицию"));
            }
            let mut current = node;
            for uci in moves {
                let (child, created) = knowledge::continuation(current, &uci)?;
                if created {
                    s.generated.insert(child.id.clone());
                }
                current = child;
            }
            if entry
                .lines
                .iter()
                .any(|l| l.end_id == current.id && Some(&l.end_id) != previous.as_ref())
            {
                return Err(error("Этот вариант уже записан"));
            }
            let forecast = Forecast {
                end_id: current.id.clone(),
                guess,
            };
            if let Some(old) = previous {
                *entry
                    .lines
                    .iter_mut()
                    .find(|l| l.end_id == old)
                    .ok_or_else(|| error("Вариант не найден"))? = forecast;
            } else {
                entry.lines.push(forecast);
            }
            entry.critical = true;
        }
        Action::Remove { end_id } => entry.lines.retain(|l| l.end_id != end_id),
        Action::Tags { game, tags } => {
            let tags = knowledge::normalize_tags(tags)?;
            if game {
                doc.metadata.insert("tags".into(), json!(tags));
            } else {
                for tag in &tags {
                    tx.execute("INSERT INTO knowledge_tag_history(tag_key,tag,last_used_at_ms) VALUES(?1,?2,?3) ON CONFLICT(tag_key) DO UPDATE SET tag=excluded.tag,last_used_at_ms=excluded.last_used_at_ms",params![tag.to_lowercase(),tag,store::now_ms()])?;
                }
                entry.tags = tags;
            }
        }
        Action::Comment { text } => {
            node.comments = if text.trim().is_empty() {
                vec![]
            } else {
                vec![text]
            }
        }
        Action::Shapes { shapes } => node.shapes = shapes,
        Action::Conclusion { text } => {
            if text.chars().count() > 16000 {
                return Err(error("Вывод слишком длинный"));
            }
            s.conclusion = text;
        }
    }
    if cleanup {
        let keep = s
            .entries
            .values()
            .flat_map(|e| e.lines.iter().map(|l| l.end_id.clone()))
            .collect();
        prune(root, &mut s.generated, &keep);
    }
    doc.metadata
        .insert("studio".into(), serde_json::to_value(s)?);
    doc.revision += 1;
    doc.updated_at_ms = store::now_ms();
    knowledge::persist_uncommitted(&tx, &doc, Some(change.expected_revision))?;
    tx.execute("UPDATE game_review_documents SET reviewed=CASE WHEN ?1 THEN 0 ELSE reviewed END,updated_at_ms=?2 WHERE document_id=?3",params![regrade,doc.updated_at_ms,doc.id])?;
    tx.commit()?;
    Ok(doc)
}

#[derive(Serialize, Clone)]
pub struct Evidence {
    pub node_id: String,
    pub evaluation: PositionEvaluation,
    pub grade: Option<&'static str>,
}
#[derive(Serialize)]
pub struct Comparison {
    pub engine: engine::EngineIdentity,
    pub positions: Vec<Evidence>,
}
pub fn compare(
    conn: &Connection,
    id: &str,
    revision: i64,
    mut cancel: impl FnMut() -> bool,
    mut progress: impl FnMut(&str, &Evidence, usize, usize),
) -> Result<Comparison, AppError> {
    let doc = knowledge::load(conn, id, None)?;
    if doc.revision != revision {
        return Err(error("Разбор изменился. Повтори сверку."));
    }
    let game = unlocked(conn, &doc)?;
    let chapter = source_chapter(&doc).unwrap();
    let mut queue = source_nodes(&game, &doc)
        .into_iter()
        .map(|n| n.node_id)
        .collect::<Vec<_>>();
    let mut seen = queue.iter().cloned().collect::<BTreeSet<_>>();
    for (start, entry) in state(&doc)?.entries {
        if !entry.critical {
            continue;
        }
        for line in entry.lines {
            let (nav, _) = knowledge::navigate_in(&doc, &chapter.id, &line.end_id)?;
            for node in nav
                .path_node_ids
                .into_iter()
                .skip_while(|n| n != &start)
                .skip(1)
            {
                if seen.insert(node.clone()) {
                    queue.push(node);
                }
            }
        }
    }
    let mut search = engine::InteractiveSearch::for_review(conn)?;
    let mut positions = Vec::<Evidence>::new();
    let mut indices = BTreeMap::<String, usize>::new();
    for node_id in &queue {
        let (nav, _) = knowledge::navigate_in(&doc, &chapter.id, node_id)?;
        let evaluation = search.evaluate(
            conn,
            &nav.initial_fen,
            &nav.path_uci,
            &nav.fen,
            None,
            &mut cancel,
        )?;
        let grade = nav.path_node_ids.iter().rev().nth(1).and_then(|parent| {
            let before = &positions[*indices.get(parent)?].evaluation;
            if [before, &evaluation].iter().any(|v| {
                !v.complete
                    || v.bound.is_some()
                    || (v.cp.is_none() && v.mate.is_none() && v.terminal_outcome.is_none())
            }) {
                return None;
            }
            Some(
                match engine_metrics::advice(before, &evaluation, &before.root_pov) {
                    Some("blunder") => "??",
                    Some("mistake") => "?",
                    Some("inaccuracy") => "?!",
                    _ => "ok",
                },
            )
        });
        indices.insert(node_id.clone(), positions.len());
        positions.push(Evidence {
            node_id: node_id.clone(),
            evaluation,
            grade,
        });
        progress(
            &search.identity.name,
            positions.last().unwrap(),
            positions.len(),
            queue.len(),
        );
    }
    unlocked(conn, &knowledge::load(conn, id, None)?)?;
    Ok(Comparison {
        engine: search.identity,
        positions,
    })
}
