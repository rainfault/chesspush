use super::*;
use crate::{
    statistics::desktop::{StatisticsRuntime, command_activity},
    storage,
};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::Manager;

async fn run<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl FnOnce(&Connection, &StatisticsRuntime) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let activity = command_activity(&app)?;
    let runtime = app.state::<Arc<StatisticsRuntime>>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        work(&storage::open(&runtime.database)?, &runtime)
    })
    .await
    .map_err(|_| error("Ошибка тренировки"))?
}
#[tauri::command]
pub async fn practice_overview(
    app: tauri::AppHandle,
    filter: Filter,
) -> Result<Overview, AppError> {
    run(app, move |conn, _| overview(conn, filter)).await
}
#[tauri::command]
pub async fn practice_open(
    app: tauri::AppHandle,
    source: Source,
    mode: Mode,
) -> Result<Prompt, AppError> {
    run(app, move |conn, _| open(conn, &source, mode)).await
}
#[tauri::command]
pub async fn practice_change(
    app: tauri::AppHandle,
    source: Source,
    action: Change,
) -> Result<(), AppError> {
    run(app, move |conn, _| change(conn, &source, action)).await
}
static CURRENT: Mutex<Option<(String, Arc<AtomicBool>)>> = Mutex::new(None);
static GATE: Mutex<()> = Mutex::new(());
async fn search<T: Send + 'static>(
    app: tauri::AppHandle,
    id: String,
    work: impl FnOnce(&Connection, &dyn Fn() -> bool) -> Result<T, AppError> + Send + 'static,
) -> Result<T, AppError> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Some((_, old)) = CURRENT.lock().map_err(error)?.replace((id, flag.clone())) {
        old.store(true, Ordering::Relaxed);
    }
    run(app, move |conn, runtime| {
        let _guard = GATE.lock().map_err(error)?;
        let cancel = || flag.load(Ordering::Relaxed) || runtime.shutdown.load(Ordering::Relaxed);
        if cancel() {
            return Err(error("Проверка отменена"));
        }
        work(conn, &cancel)
    })
    .await
}
#[tauri::command]
pub async fn practice_submit(app: tauri::AppHandle, request: Attempt) -> Result<Report, AppError> {
    search(app, request.attempt_id.clone(), move |conn, cancel| {
        submit(conn, request, cancel)
    })
    .await
}
#[tauri::command]
pub async fn practice_hint(
    app: tauri::AppHandle,
    source: Source,
    mode: Mode,
    attempt_id: String,
) -> Result<String, AppError> {
    search(app, attempt_id, move |conn, cancel| {
        calculation::hint(conn, &source, mode, cancel)
    })
    .await
}
#[tauri::command]
pub fn practice_cancel(attempt_id: String) -> Result<(), AppError> {
    if let Some((id, flag)) = CURRENT.lock().map_err(error)?.as_ref()
        && id == &attempt_id
    {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}
