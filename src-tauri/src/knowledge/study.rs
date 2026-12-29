//! Study editing uses the same documents, replay, revisions and indexes as repertoire.
use super::*;
use std::collections::BTreeSet;

#[derive(Serialize)]
struct ChapterPreview {
    id: String,
    title: String,
}

#[derive(Serialize)]
pub struct Entry {
    id: String,
    title: String,
    revision: i64,
    category: String,
    tags: Vec<String>,
    related: BTreeSet<String>,
    chapter_count: usize,
    preview_chapters: Vec<ChapterPreview>,
    excerpt: String,
}

#[derive(Serialize)]
pub struct Library {
    entries: Vec<Entry>,
    colors: BTreeMap<String, String>,
}

fn related(conn: &Connection, id: &str) -> Result<BTreeSet<String>, AppError> {
    let mut q = conn.prepare_cached(
        "SELECT first_id FROM knowledge_relations WHERE second_id=?1
         UNION ALL SELECT second_id FROM knowledge_relations WHERE first_id=?1",
    )?;
    Ok(q.query_map([id], |r| r.get(0))?.collect::<Result<_, _>>()?)
}

fn category(doc: &KnowledgeDocument, chapters: usize, first_nodes: usize) -> &str {
    doc.metadata
        .get("category")
        .and_then(Value::as_str)
        .unwrap_or(match (chapters, first_nodes) {
            (0, _) => "Заметка",
            (1, 1) => "Позиция",
            _ => "Теория",
        })
}

pub fn library(conn: &Connection) -> Result<Library, AppError> {
    let tx = conn.unchecked_transaction()?;
    let colors = tx
        .prepare("SELECT tag_key,color FROM knowledge_tag_colors")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut entries = vec![];
    // Keep the catalogue bounded per study. The card links to chapter IDs;
    // loading a variation tree is only necessary when opening the study.
    let mut q = tx.prepare(
        "SELECT json_extract(data_json,'$.header'),json_array_length(data_json,'$.chapters'),
          coalesce(json_array_length(data_json,'$.chapters[0].nodes'),0),
          json_extract(data_json,'$.chapters[0].header.id'),
          json_extract(data_json,'$.chapters[0].header.title'),
          json_extract(data_json,'$.chapters[1].header.id'),
          json_extract(data_json,'$.chapters[1].header.title'),
          json_extract(data_json,'$.chapters[2].header.id'),
          json_extract(data_json,'$.chapters[2].header.title')
         FROM knowledge_documents WHERE kind='study' ORDER BY created_at_ms DESC,id",
    )?;
    let mut rows = q.query([])?;
    while let Some(row) = rows.next()? {
        let doc: KnowledgeDocument =
            serde_json::from_str(row.get_ref(0)?.as_str().map_err(error)?)?;
        let chapters: usize = row.get(1)?;
        let mut preview_chapters = Vec::new();
        for i in 0..chapters.min(3) {
            preview_chapters.push(ChapterPreview {
                id: row.get(3 + 2 * i)?,
                title: row.get(4 + 2 * i)?,
            });
        }
        let mut excerpt = String::new();
        if chapters == 0 {
            let text = doc
                .metadata
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("");
            let mut chars = text.trim().split("\n\n").next().unwrap_or("").chars();
            excerpt.extend(chars.by_ref().take(240));
            if chars.next().is_some() {
                excerpt.push('…');
            }
        }
        entries.push(Entry {
            chapter_count: chapters,
            preview_chapters,
            excerpt,
            related: related(&tx, &doc.id)?,
            tags: document_tags(&doc),
            category: category(&doc, chapters, row.get(2)?).into(),
            id: doc.id,
            title: doc.title,
            revision: doc.revision,
        });
    }
    Ok(Library { entries, colors })
}

pub fn search(conn: &Connection, query: &str) -> Result<Vec<String>, AppError> {
    let normalize = |s: &str| s.to_lowercase().replace('ё', "е");
    let query = normalize(query);
    let terms = query.split_whitespace().collect::<Vec<_>>();
    let mut hits = vec![];
    let mut q = conn.prepare("SELECT data_json FROM knowledge_documents WHERE kind='study'")?;
    for json in q.query_map([], |r| r.get::<_, String>(0))? {
        let disk: DiskDocument = serde_json::from_str(&json?)?;
        let d = disk.header;
        let first = disk.chapters.first().map_or(0, |ch| ch.nodes.len());
        let mut fields = vec![d.title.as_str(), category(&d, disk.chapters.len(), first)];
        fields.extend(d.metadata.get("text").and_then(Value::as_str));
        let tags = document_tags(&d);
        fields.extend(tags.iter().map(String::as_str));
        for ch in &disk.chapters {
            fields.push(&ch.header.title);
            fields.extend(ch.header.headers.values().map(String::as_str));
            for entry in &ch.nodes {
                let n = &entry.value;
                fields.push(&n.fen);
                fields.extend(n.san.as_deref());
                fields.extend(n.uci.as_deref());
                fields.extend(
                    n.comments
                        .iter()
                        .chain(&n.starting_comments)
                        .map(String::as_str),
                );
            }
        }
        let text = normalize(&fields.join(" "));
        if terms.iter().all(|word| text.contains(word)) {
            hits.push(d.id);
        }
    }
    Ok(hits)
}

pub fn prepare(
    pgn: Option<String>,
    fen: Option<String>,
    links: Vec<KnowledgeLink>,
) -> Result<Vec<Chapter>, AppError> {
    if let Some(raw) = pgn {
        if raw.len() > 8 * 1024 * 1024 {
            return Err(error("Размер PGN должен быть не больше 8 МБ"));
        }
        return parse_pgn(raw.trim_start_matches('\u{feff}'));
    }
    validate_links(&links)?;
    Ok(vec![chapter("Позиция".into(), fen.as_deref(), links)?])
}

// Flat, ordered edit data avoids IPC nesting limits for long games. Do not accept
// computed positions, SAN, attachment or existing provenance metadata from the UI.
#[derive(Deserialize)]
struct Edit {
    id: String,
    parent: Option<String>,
    uci: Option<String>,
    comments: Vec<String>,
    #[serde(default)]
    starting_comments: Vec<String>,
    nags: Vec<u8>,
    shapes: Vec<Shape>,
}

#[derive(Deserialize)]
struct ChapterDraft {
    id: String,
    title: String,
    initial_fen: String,
    headers: BTreeMap<String, String>,
    source_pgn: Option<String>,
    links: Vec<KnowledgeLink>,
    focus: String,
    nodes: Vec<Edit>,
}

#[derive(Deserialize)]
pub struct Draft {
    id: Option<String>,
    revision: i64,
    side: Option<String>,
    title: String,
    category: String,
    text: String,
    tags: Vec<String>,
    chapters: Vec<ChapterDraft>,
    // None on automatic annotation writes: never overwrite concurrent link edits.
    related: Option<BTreeSet<String>>,
    #[serde(default)]
    previous_related: BTreeSet<String>,
    #[serde(default)]
    colors: BTreeMap<String, Option<String>>,
}

fn restore_chapter(draft: ChapterDraft, old: Option<&Chapter>) -> Result<Chapter, AppError> {
    let mut ch = chapter(
        draft.title.trim().into(),
        Some(&draft.initial_fen),
        draft.links,
    )?;
    if ch.title.is_empty() || draft.id.is_empty() {
        return Err(error("Введите название главы"));
    }
    ch.id = draft.id;
    if let Some(old) = old {
        if old.initial_fen != ch.initial_fen
            || old.root.id != draft.nodes.first().map_or("", |n| &n.id)
        {
            return Err(error("Исходная позиция главы изменилась"));
        }
        ch.links = old.links.clone();
        ch.source_pgn = old.source_pgn.clone();
    } else {
        ch.source_pgn = draft.source_pgn;
    }
    let base = old.map(|c| &c.headers).unwrap_or(&draft.headers);
    if old.is_none() || base != &draft.headers {
        validate_headers(base, &draft.headers)?;
    }
    ch.headers = draft.headers;
    // Preorder guarantees that a parent must still be on the active path.
    let mut path = vec![];
    for (i, edit) in draft.nodes.into_iter().enumerate() {
        let n = if i == 0 && edit.parent.is_none() && edit.uci.is_none() {
            &mut ch.root
        } else {
            let parent = edit.parent.ok_or_else(|| error("Нет родительского узла"))?;
            while at(&ch.root, &path).id != parent {
                path.pop()
                    .ok_or_else(|| error("Некорректный порядок вариантов"))?;
            }
            if path.len() >= MAX_DEPTH {
                return Err(error("Слишком длинная линия"));
            }
            let before = at_mut(&mut ch.root, &path);
            path.push(before.children.len());
            let (child, added) = continuation(before, edit.uci.as_deref().unwrap_or(""))?;
            if !added {
                return Err(error("Повтор хода в варианте"));
            }
            child
        };
        if edit.id.is_empty() {
            return Err(error("Отсутствует ID узла"));
        }
        n.id = edit.id;
        n.comments = edit.comments;
        n.starting_comments = edit.starting_comments;
        n.nags = edit.nags;
        n.shapes = edit.shapes;
    }
    node_path(&ch.root, &draft.focus)?;
    Ok(ch)
}

fn build(draft: Draft, old: Option<KnowledgeDocument>) -> Result<KnowledgeDocument, AppError> {
    let now = now_ms();
    let mut doc = match old {
        Some(doc) if doc.kind != "study" => return Err(error("Документ не является знанием")),
        Some(doc) if doc.revision != draft.revision => {
            return Err(AppError::new(
                "conflict",
                "Знание изменено. Откройте актуальную версию.",
            ));
        }
        Some(doc) => doc,
        None => KnowledgeDocument {
            id: new_id("knowledge")?,
            kind: "study".into(),
            side: "both".into(),
            created_at_ms: now,
            updated_at_ms: now,
            revision: 0,
            metadata: BTreeMap::new(),
            chapters: vec![],
            title: String::new(),
        },
    };
    if draft.chapters.len() > MAX_CHAPTERS
        || draft
            .chapters
            .iter()
            .map(|ch| ch.nodes.len())
            .sum::<usize>()
            > MAX_NODES
    {
        return Err(error("Превышен размер шахматного документа"));
    }
    if draft.chapters.is_empty() && fragments::is_active(&doc) {
        return Err(error("Сначала отключите знание от репертуара"));
    }
    let mut focus = BTreeMap::new();
    let mut chapters = vec![];
    for ch in draft.chapters {
        let old = doc.chapters.iter().find(|c| c.id == ch.id);
        focus.insert(ch.id.clone(), ch.focus.clone());
        chapters.push(restore_chapter(ch, old)?);
    }
    // A surviving ID must denote exactly the same path, even after promotion.
    let mut prior = BTreeMap::new();
    for ch in &doc.chapters {
        let mut stack = vec![(&ch.root, &ch.id)];
        while let Some((n, parent)) = stack.pop() {
            prior.insert(&n.id, (parent, &n.uci));
            stack.extend(n.children.iter().map(|v| (v, &n.id)));
        }
    }
    for ch in &chapters {
        let mut stack = vec![(&ch.root, &ch.id)];
        while let Some((n, parent)) = stack.pop() {
            if prior.get(&n.id).is_some_and(|p| *p != (parent, &n.uci)) {
                return Err(error("Узел нельзя перенести в другую позицию"));
            }
            stack.extend(n.children.iter().map(|v| (v, &n.id)));
        }
    }
    doc.chapters = chapters;
    if let Some(side) = draft.side {
        if side != doc.side && fragments::is_active(&doc) {
            return Err(error("Измените сторону в настройках репертуара знания"));
        }
        doc.side = side;
    }
    doc.revision += 1;
    doc.updated_at_ms = now;
    doc.title = draft.title.trim().into();
    doc.metadata
        .insert("text".into(), Value::String(draft.text));
    doc.metadata
        .insert("category".into(), Value::String(draft.category));
    doc.metadata.insert(
        "tags".into(),
        serde_json::to_value(normalize_tags(draft.tags)?)?,
    );
    doc.metadata
        .insert("focus".into(), serde_json::to_value(&focus)?);
    // Keep legacy metadata unless its chapter was explicitly deleted.
    if doc
        .metadata
        .get("card_chapter")
        .and_then(Value::as_str)
        .is_some_and(|id| !focus.contains_key(id))
    {
        doc.metadata.remove("card_chapter");
    }
    Ok(doc)
}

pub fn export(draft: Draft) -> Result<String, AppError> {
    export_document(&build(draft, None)?)
}

pub fn save(conn: &Connection, mut draft: Draft) -> Result<KnowledgeDocument, AppError> {
    let old = draft
        .id
        .as_deref()
        .map(|id| load(conn, id, None))
        .transpose()?;
    let expected = old.as_ref().map(|d| d.revision);
    let links = draft.related.take();
    let previous = std::mem::take(&mut draft.previous_related);
    let colors = std::mem::take(&mut draft.colors);
    let doc = build(draft, old)?;
    let tx = rusqlite::Transaction::new_unchecked(conn, rusqlite::TransactionBehavior::Immediate)?;
    persist_uncommitted(&tx, &doc, expected)?;
    if let Some(ids) = links {
        if related(&tx, &doc.id)? != previous {
            return Err(AppError::new(
                "conflict",
                "Связи знания изменились. Обновите библиотеку.",
            ));
        }
        tx.execute(
            "DELETE FROM knowledge_relations WHERE first_id=?1 OR second_id=?1",
            [&doc.id],
        )?;
        for target in ids {
            if target==doc.id || tx.execute(
                "INSERT INTO knowledge_relations SELECT min(?1,id),max(?1,id) FROM knowledge_documents WHERE id=?2 AND kind='study'",
                params![doc.id,target])?!=1 {
                return Err(error("Связанное знание недоступно"));
            }
        }
    }
    for (tag, color) in colors {
        if let Some(value) = color {
            if value.len() != 7
                || !value.starts_with('#')
                || !value[1..].bytes().all(|v| v.is_ascii_hexdigit())
            {
                return Err(error("Некорректный цвет тега"));
            }
            tx.execute("INSERT INTO knowledge_tag_colors VALUES(?1,?2) ON CONFLICT(tag_key) DO UPDATE SET color=excluded.color",params![tag,value])?;
        } else {
            tx.execute("DELETE FROM knowledge_tag_colors WHERE tag_key=?1", [tag])?;
        }
    }
    tx.commit()?;
    Ok(doc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(title: &str) -> Draft {
        serde_json::from_value(json!({
            "title":title,"category":"Принцип","text":"Сначала проверь шахи и взятия.",
            "revision":0,"tags":[],"related":[],"chapters":[]
        }))
        .unwrap()
    }

    #[test]
    fn upgrade_from_12_preserves_imported_studies_and_backs_up_before_migration() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.sqlite3");
        let db = crate::storage::open(&path).unwrap();
        db.execute_batch(
            "DROP TABLE knowledge_card_reviews; DROP TABLE knowledge_tag_colors;
            DROP TABLE knowledge_relations; PRAGMA user_version=12;",
        )
        .unwrap();
        let mut old = vec![];
        for pgn in ["*", "1.e4 c5 (1...e5 {Открытая игра}) 2.Nf3 *"] {
            old.push(
                import(
                    &db,
                    ImportRequest {
                        title: "Импорт".into(),
                        kind: "study".into(),
                        side: "both".into(),
                        pgn: pgn.into(),
                        document_id: None,
                        expected_revision: None,
                    },
                )
                .unwrap(),
            );
        }
        drop(db);
        let db = crate::storage::open(&path).unwrap();
        let backup = dir
            .path()
            .read_dir()
            .unwrap()
            .flatten()
            .find(|f| f.file_name().to_string_lossy().contains("before-study-v12"))
            .unwrap();
        let before = Connection::open(backup.path()).unwrap();
        assert_eq!(
            before
                .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            12
        );
        let catalog = library(&db).unwrap();
        assert_eq!(catalog.entries.len(), 2);
        for (doc, kind) in old.iter().zip(["Позиция", "Теория"]) {
            assert_eq!(load(&before, &doc.id, None).unwrap(), *doc);
            assert_eq!(load(&db, &doc.id, None).unwrap(), *doc);
            let entry = catalog.entries.iter().find(|e| e.id == doc.id).unwrap();
            assert_eq!(entry.category, kind);
            assert_eq!(entry.chapter_count, 1);
            assert_eq!(entry.preview_chapters[0].id, doc.chapters[0].id);
            assert_eq!(entry.preview_chapters[0].title, doc.chapters[0].title);
            assert!(entry.excerpt.is_empty());
            assert!(entry.related.is_empty());
        }
        assert_eq!(search(&db, "открытая g1f3").unwrap(), [old[1].id.clone()]);
    }

    #[test]
    fn library_previews_keep_order_and_limit_chapters_and_text() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::storage::open(&dir.path().join("library.sqlite")).unwrap();
        let mut draft = text("План");
        draft.text = format!("{}\n\nВторой абзац", "ш".repeat(250));
        let note = save(&db, draft).unwrap();
        let study = import(
            &db,
            ImportRequest {
                title: "Варианты".into(),
                kind: "study".into(),
                side: "both".into(),
                pgn: (1..=4)
                    .map(|i| format!("[Event \"Глава {i}\"]\n\n1.e4 *\n\n"))
                    .collect(),
                document_id: None,
                expected_revision: None,
            },
        )
        .unwrap();
        let entries = library(&db).unwrap().entries;
        let entry = entries.iter().find(|e| e.id == study.id).unwrap();
        assert_eq!(entry.chapter_count, 4);
        assert_eq!(entry.preview_chapters.len(), 3);
        for (preview, chapter) in entry.preview_chapters.iter().zip(&study.chapters) {
            assert_eq!(preview.id, chapter.id);
            assert_eq!(preview.title, chapter.title);
        }
        let entry = entries.iter().find(|e| e.id == note.id).unwrap();
        assert_eq!(entry.excerpt, format!("{}…", "ш".repeat(240)));
        assert!(entry.preview_chapters.is_empty());
        assert_eq!(search(&db, "второй абзац").unwrap(), [note.id]);
    }

    #[test]
    fn text_relations_colors_and_attempts_survive_restart_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.sqlite3");
        let conn = crate::storage::open(&path).unwrap();
        let first = save(&conn, text("Расчёт")).unwrap();
        assert!(first.chapters.is_empty());
        assert!(export_document(&first).is_err());
        assert_eq!(search(&conn, "взятия расчет").unwrap(), [first.id.clone()]);
        let mut b = text("Подсказка");
        b.tags = vec!["Идея".into()];
        b.colors.insert("идея".into(), Some("#aa0011".into()));
        b.related = Some(BTreeSet::from([first.id.clone()]));
        let second = save(&conn, b).unwrap();
        conn.execute(
            "INSERT INTO knowledge_card_reviews(attempt_id,document_id,revision,grade,reviewed_at_ms)
             VALUES('legacy',?1,1,1,?2)",
            params![first.id,now_ms()],
        ).unwrap();
        drop(conn);
        let conn = crate::storage::open(&path).unwrap();
        let snapshot = library(&conn).unwrap();
        assert_eq!(snapshot.colors["идея"], "#aa0011");
        let entry = snapshot.entries.iter().find(|e| e.id == first.id).unwrap();
        assert_eq!(entry.category, "Принцип");
        assert!(entry.related.contains(&second.id));
        let mut edit = text("Изменено");
        edit.id = Some(first.id.clone());
        edit.revision = 1;
        // The inverse relation changed since this editor opened. No new revision.
        assert!(save(&conn, edit).is_err());
        assert_eq!(load(&conn, &first.id, None).unwrap(), first);
        let mut edit = text("Изменено");
        edit.id = Some(first.id.clone());
        edit.revision = 1;
        edit.previous_related = entry.related.clone();
        save(&conn, edit).unwrap();
        assert!(related(&conn, &second.id).unwrap().is_empty());
        assert_eq!(load(&conn, &first.id, Some(1)).unwrap(), first);
        let count = || {
            conn.query_row("SELECT count(*) FROM knowledge_card_reviews", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(count(), 1);
        delete_study(&conn, &first.id, 2).unwrap();
        assert_eq!(count(), 0);
    }

    #[test]
    fn flat_draft_replays_moves_and_rejects_retargeting_and_partial_writes() {
        let dir = tempfile::tempdir().unwrap();
        let conn = crate::storage::open(&dir.path().join("notes.sqlite3")).unwrap();
        let mut raw = json!({"revision":0,"title":"Материал","category":"Паттерн","text":"","tags":["тег"],
        "chapters":[{
            "id":"ch","title":"Партия","headers":{},"initial_fen":INITIAL_FEN,"links":[],"focus":"m",
            "nodes":[{"id":"r","comments":[],"shapes":[],"nags":[]},
                     {"id":"m","parent":"r","uci":"e2e4","comments":["[%eval 0.3,12]"],"shapes":[],"nags":[1]},
                     {"id":"v","parent":"r","uci":"d2d4","comments":[],"shapes":[],"nags":[]}]
        }]});
        let write = |v: &Value| save(&conn, serde_json::from_value(v.clone()).unwrap());
        let doc = write(&raw).unwrap();
        assert_eq!(doc.metadata["focus"]["ch"], "m");
        assert_eq!(doc.chapters[0].root.children[0].san.as_deref(), Some("e4"));
        assert!(export_document(&doc).unwrap().contains("[%eval 0.3,12]"));
        raw["id"] = json!(doc.id);
        raw["revision"] = json!(1);
        raw["chapters"][0]["nodes"][1]["uci"] = json!("a2a3");
        assert!(write(&raw).is_err());
        raw["chapters"][0]["nodes"][1]["uci"] = json!("e2e4");
        raw["colors"] = json!({"тег":"#xxxxxx"});
        assert!(write(&raw).is_err());
        assert_eq!(load(&conn, &doc.id, None).unwrap(), doc);
        raw["colors"] = json!({});
        raw["chapters"][0]["nodes"]
            .as_array_mut()
            .unwrap()
            .swap(1, 2);
        let updated = write(&raw).unwrap();
        assert_eq!(updated.chapters[0].root.children[0].id, "v");
        assert!(write(&raw).is_err());
        assert!(load(&conn, &doc.id, Some(3)).is_err());
    }
}
