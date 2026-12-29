//! Thin asynchronous native boundary over the shared headless document API.
use super::*;
use crate::{
    statistics::{
        desktop::{LiveSearch, StatisticsRuntime, command_activity},
        engine::{StudyAnalysis, StudyProgress},
    },
    storage,
};
use std::sync::Arc;
use tauri::{Emitter, Manager};

static STUDY_SEARCH: LiveSearch = LiveSearch::new();

#[tauri::command]
pub async fn study_analyze(
    app: tauri::AppHandle,
    request_id: String,
    request: StudyAnalysis,
    progress: tauri::ipc::Channel<StudyProgress>,
) -> Result<(), AppError> {
    STUDY_SEARCH
        .run(app, request_id, move |conn, cancel| {
            request.run(conn, cancel, |value| progress.send(value).map_err(error))
        })
        .await
}

#[tauri::command]
pub fn study_cancel_analysis(request_id: String) -> Result<(), AppError> {
    STUDY_SEARCH.cancel(&request_id)
}

fn database(app: &tauri::AppHandle) -> std::path::PathBuf {
    app.state::<Arc<StatisticsRuntime>>().database.clone()
}

async fn study_task<T: Send + 'static>(
    app: tauri::AppHandle,
    task: impl FnOnce(&Connection) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        task(&storage::open(&path)?)
    })
    .await
    .map_err(|_| error("Ошибка библиотеки знаний"))?
}

#[tauri::command]
pub async fn study_library(app: tauri::AppHandle) -> Result<study::Library, AppError> {
    study_task(app, study::library).await
}
#[tauri::command]
pub async fn study_search(app: tauri::AppHandle, query: String) -> Result<Vec<String>, AppError> {
    study_task(app, move |conn| study::search(conn, &query)).await
}
#[tauri::command]
pub async fn study_prepare(
    pgn: Option<String>,
    fen: Option<String>,
    links: Vec<KnowledgeLink>,
) -> Result<Vec<Chapter>, AppError> {
    tauri::async_runtime::spawn_blocking(move || study::prepare(pgn, fen, links))
        .await
        .map_err(|_| error("Не удалось открыть главу"))?
}
#[tauri::command]
pub async fn study_export(draft: study::Draft, path: Option<String>) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let pgn = study::export(draft)?;
        if let Some(path) = path {
            write_pgn(std::path::Path::new(&path), &pgn)?;
        }
        Ok(pgn)
    })
    .await
    .map_err(|_| error("Не удалось подготовить PGN"))?
}
#[derive(Serialize)]
pub struct SavedStudy {
    id: String,
    revision: i64,
    updated_at_ms: i64,
}
#[tauri::command]
pub async fn study_save(
    app: tauri::AppHandle,
    draft: study::Draft,
) -> Result<SavedStudy, AppError> {
    let saved = study_task(app.clone(), move |conn| study::save(conn, draft)).await?;
    let _ = app.emit("knowledge-updated", ());
    Ok(SavedStudy {
        id: saved.id,
        revision: saved.revision,
        updated_at_ms: saved.updated_at_ms,
    })
}
#[tauri::command]
pub async fn knowledge_tag_suggestions(
    app: tauri::AppHandle,
    query: String,
) -> Result<Vec<String>, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        tag_suggestions(&storage::open(&path)?, &query)
    })
    .await
    .map_err(|_| error("Список тегов недоступен"))?
}
#[tauri::command]
pub async fn knowledge_delete_study(
    app: tauri::AppHandle,
    document_id: String,
    expected_revision: i64,
) -> Result<(), AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        delete_study(&storage::open(&path)?, &document_id, expected_revision)?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(())
    })
    .await
    .map_err(|_| error("Не удалось удалить знание"))?
}
#[tauri::command]
pub async fn knowledge_import_file(
    app: tauri::AppHandle,
    path: String,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let value = import_file(&storage::open(&database)?, std::path::Path::new(&path))?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(value)
    })
    .await
    .map_err(|_| error("Не удалось импортировать файл PGN"))?
}
#[tauri::command]
pub async fn knowledge_export_file(
    app: tauri::AppHandle,
    document_id: String,
    path: String,
    revision: Option<i64>,
) -> Result<(), AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        export_file(
            &storage::open(&database)?,
            &document_id,
            revision,
            std::path::Path::new(&path),
        )
    })
    .await
    .map_err(|_| error("Не удалось сохранить файл PGN"))?
}
#[tauri::command]
pub async fn knowledge_list(app: tauri::AppHandle) -> Result<Vec<DocumentSummary>, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        list(&storage::open(&path)?)
    })
    .await
    .map_err(|_| error("Список документов недоступен"))?
}
#[tauri::command]
pub async fn knowledge_load(
    app: tauri::AppHandle,
    document_id: String,
    revision: Option<i64>,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        load(&storage::open(&path)?, &document_id, revision)
    })
    .await
    .map_err(|_| error("Документ недоступен"))?
}
#[tauri::command]
pub async fn knowledge_create(
    app: tauri::AppHandle,
    request: CreateRequest,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let result = create(&storage::open(&path)?, request)?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| error("Не удалось создать документ"))?
}
#[tauri::command]
pub async fn knowledge_import(
    app: tauri::AppHandle,
    request: ImportRequest,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let result = import(&storage::open(&path)?, request)?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| error("Не удалось импортировать PGN"))?
}
#[tauri::command]
pub async fn knowledge_apply(
    app: tauri::AppHandle,
    document_id: String,
    expected_revision: i64,
    operation: EditOperation,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let result = apply(
            &storage::open(&path)?,
            &document_id,
            expected_revision,
            operation,
        )?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| error("Не удалось сохранить документ"))?
}
#[tauri::command]
pub async fn knowledge_export(
    app: tauri::AppHandle,
    document_id: String,
    revision: Option<i64>,
) -> Result<String, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        export_document(&load(&storage::open(&path)?, &document_id, revision)?)
    })
    .await
    .map_err(|_| error("Не удалось экспортировать PGN"))?
}
#[tauri::command]
pub async fn knowledge_navigate(
    app: tauri::AppHandle,
    document_id: String,
    chapter_id: String,
    node_id: String,
    revision: Option<i64>,
) -> Result<Navigation, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        navigate(
            &storage::open(&path)?,
            &document_id,
            &chapter_id,
            &node_id,
            revision,
        )
    })
    .await
    .map_err(|_| error("Позиция документа недоступна"))?
}
#[tauri::command]
pub async fn knowledge_attach_file(
    app: tauri::AppHandle,
    path: String,
    side: String,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let result = fragments::attach_file(
            &storage::open(&database)?,
            std::path::Path::new(&path),
            &side,
        )?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| error("Не удалось прикрепить PGN"))?
}
#[tauri::command]
pub async fn knowledge_set_attachment(
    app: tauri::AppHandle,
    document_id: String,
    expected_revision: i64,
    active: bool,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let result = fragments::set_attachment(
            &storage::open(&database)?,
            &document_id,
            expected_revision,
            active,
        )?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(result)
    })
    .await
    .map_err(|_| error("Не удалось обновить репертуар"))?
}
#[tauri::command]
pub async fn knowledge_repertoire(
    app: tauri::AppHandle,
    side: String,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        fragments::combined(&storage::open(&database)?, &side)
    })
    .await
    .map_err(|_| error("Не удалось открыть общий репертуар"))?
}
#[tauri::command]
pub async fn knowledge_repertoire_export(
    app: tauri::AppHandle,
    side: String,
    path: String,
) -> Result<(), AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        fragments::export_combined(
            &storage::open(&database)?,
            &side,
            std::path::Path::new(&path),
        )
    })
    .await
    .map_err(|_| error("Не удалось сохранить PGN"))?
}

#[tauri::command]
pub async fn knowledge_delete_repertoire(
    app: tauri::AppHandle,
    document_id: String,
    expected_revision: i64,
) -> Result<(), AppError> {
    let activity = command_activity(&app)?;
    let database = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        fragments::delete_repertoire(&storage::open(&database)?, &document_id, expected_revision)?;
        let _ = handle.emit("knowledge-updated", ());
        Ok(())
    })
    .await
    .map_err(|_| error("Не удалось удалить репертуар"))?
}
