//! Native boundary for the personal game-review use cases.
use crate::{
    domain::AppError,
    game_review,
    knowledge::KnowledgeDocument,
    statistics::desktop::{LiveSearch, StatisticsRuntime, command_activity},
    storage,
};
use std::sync::Arc;
use tauri::{Emitter, Manager};

static REVIEW_SEARCH: LiveSearch = LiveSearch::new();
fn notify(app: &tauri::AppHandle) {
    for name in [
        "game-review-updated",
        "knowledge-updated",
        "statistics-updated",
    ] {
        let _ = app.emit(name, ());
    }
}
#[tauri::command]
pub async fn game_review_list(
    app: tauri::AppHandle,
    request: game_review::ListRequest,
) -> Result<game_review::GamePage, AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        game_review::list(&storage::open(&path)?, request)
    })
    .await
    .map_err(|_| AppError::new("game_review", "Список партий недоступен"))?
}
#[tauri::command]
pub async fn game_review_open(
    app: tauri::AppHandle,
    game_id: String,
    account_id: Option<String>,
    source_revision: Option<i64>,
) -> Result<game_review::Review, AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let review = game_review::open(
            &storage::open(&path)?,
            &game_id,
            account_id.as_deref(),
            source_revision,
        )?;
        if review.created {
            notify(&handle);
        }
        Ok(review)
    })
    .await
    .map_err(|_| AppError::new("game_review", "Разбор партии недоступен"))?
}
#[tauri::command]
pub async fn game_review_mark(
    app: tauri::AppHandle,
    game_id: String,
    account_id: Option<String>,
    source_revision: i64,
    reviewed: bool,
) -> Result<(), AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        game_review::mark(
            &storage::open(&path)?,
            &game_id,
            account_id.as_deref(),
            source_revision,
            reviewed,
        )?;
        notify(&handle);
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("game_review", "Не удалось сохранить отметку партии"))?
}
#[tauri::command]
pub async fn game_review_save_knowledge(
    app: tauri::AppHandle,
    request: game_review::SaveKnowledgeRequest,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let document = game_review::save_knowledge(&storage::open(&path)?, request)?;
        notify(&handle);
        Ok(document)
    })
    .await
    .map_err(|_| AppError::new("game_review", "Не удалось сохранить знание"))?
}
#[tauri::command]
pub async fn knowledge_use_repertoire(
    app: tauri::AppHandle,
    document_id: String,
    expected_revision: i64,
    side: String,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let document = game_review::use_repertoire(
            &storage::open(&path)?,
            &document_id,
            expected_revision,
            &side,
        )?;
        notify(&handle);
        Ok(document)
    })
    .await
    .map_err(|_| AppError::new("game_review", "Не удалось подключить знание к репертуару"))?
}
#[tauri::command]
pub async fn game_review_edit(
    app: tauri::AppHandle,
    request: game_review::studio::Change,
) -> Result<KnowledgeDocument, AppError> {
    let activity = command_activity(&app)?;
    let path = app.state::<Arc<StatisticsRuntime>>().database.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let doc = game_review::studio::edit(&storage::open(&path)?, request)?;
        let _ = app.emit("game-review-updated", ());
        Ok(doc)
    })
    .await
    .map_err(|_| AppError::new("game_review", "Не удалось сохранить разбор"))?
}
#[tauri::command]
pub async fn game_review_compare(
    app: tauri::AppHandle,
    document_id: String,
    revision: i64,
    request_id: String,
    progress: tauri::ipc::Channel<serde_json::Value>,
) -> Result<game_review::studio::Comparison, AppError> {
    REVIEW_SEARCH
        .run(app, request_id, move |conn, cancel| {
            game_review::studio::compare(
                conn,
                &document_id,
                revision,
                cancel,
                |name, evidence, done, total| {
                    let _ = progress.send(
                    serde_json::json!({"name":name,"position":evidence,"done":done,"total":total}),
                );
                },
            )
        })
        .await
}
#[tauri::command]
pub async fn game_review_evaluate(
    app: tauri::AppHandle,
    document_id: String,
    revision: i64,
    chapter_id: String,
    node_id: String,
    request_id: String,
) -> Result<game_review::LiveEvaluation, AppError> {
    REVIEW_SEARCH
        .run(app, request_id, move |conn, cancel| {
            game_review::evaluate(conn, &document_id, revision, &chapter_id, &node_id, cancel)
        })
        .await
}
#[tauri::command]
pub fn game_review_cancel_evaluation(request_id: String) -> Result<(), AppError> {
    REVIEW_SEARCH.cancel(&request_id)
}
