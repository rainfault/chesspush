//! Native commands and application-lifetime workers for personal Statistics.
use super::{engine, metrics, projection, query, store, sync, types::*};
use crate::{domain::AppError, lichess::LichessService, storage};
use serde::Serialize;
use std::{
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

pub struct StatisticsRuntime {
    pub database: PathBuf,
    pub shutdown: AtomicBool,
    pub workers: AtomicUsize,
    pub sync_requested: AtomicBool,
    pub sync_cancel: AtomicBool,
    // A reset must wait for the current polling run before replacing its observation boundary.
    pub sync_gate: Mutex<()>,
}
// Count owned work before dispatch, so shutdown cannot race a not-yet-started task.
// Capturing this guard also releases activity on panic or a dropped task closure.
pub(crate) struct RuntimeActivity(Arc<StatisticsRuntime>);
impl RuntimeActivity {
    fn acquire(runtime: Arc<StatisticsRuntime>) -> Result<Self, AppError> {
        if runtime.shutdown.load(Ordering::SeqCst) {
            return Err(AppError::new("cancelled", "ChessPush закрывается"));
        }
        runtime.workers.fetch_add(1, Ordering::SeqCst);
        let activity = Self(runtime);
        if activity.0.shutdown.load(Ordering::SeqCst) {
            return Err(AppError::new("cancelled", "ChessPush закрывается"));
        }
        Ok(activity)
    }
}
impl Drop for RuntimeActivity {
    fn drop(&mut self) {
        self.0.workers.fetch_sub(1, Ordering::SeqCst);
    }
}
pub(crate) fn command_activity(app: &tauri::AppHandle) -> Result<RuntimeActivity, AppError> {
    RuntimeActivity::acquire(app.state::<Arc<StatisticsRuntime>>().inner().clone())
}

// Each analysis view owns its latest request. A new search waits for the
// previous UCI process in that view to exit, including on application shutdown.
pub(crate) struct LiveSearch {
    job: Mutex<Option<(String, Arc<AtomicBool>)>>,
    gate: Mutex<()>,
}

impl LiveSearch {
    pub(crate) const fn new() -> Self {
        Self {
            job: Mutex::new(None),
            gate: Mutex::new(()),
        }
    }

    pub(crate) async fn run<T: Send + 'static>(
        &'static self,
        app: tauri::AppHandle,
        request_id: String,
        run: impl FnOnce(&rusqlite::Connection, &mut dyn FnMut() -> bool) -> Result<T, AppError>
        + Send
        + 'static,
    ) -> Result<T, AppError> {
        if request_id.is_empty() || request_id.len() > 100 {
            return Err(AppError::new("validation", "Некорректный запрос анализа"));
        }
        let activity = command_activity(&app)?;
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut job = self
                .job
                .lock()
                .map_err(|_| AppError::new("engine", "Анализ недоступен"))?;
            if let Some((_, previous)) = job.replace((request_id.clone(), cancel.clone())) {
                previous.store(true, Ordering::Relaxed);
            }
        }
        tauri::async_runtime::spawn_blocking(move || {
            let runtime = &activity.0;
            let result = (|| {
                let _gate = self
                    .gate
                    .lock()
                    .map_err(|_| AppError::new("engine", "Анализ недоступен"))?;
                let mut stopped =
                    || cancel.load(Ordering::Relaxed) || runtime.shutdown.load(Ordering::Relaxed);
                if stopped() {
                    return Err(AppError::new("cancelled", "Анализ отменён"));
                }
                run(&storage::open(&runtime.database)?, &mut stopped)
            })();
            if let Ok(mut job) = self.job.lock()
                && job.as_ref().is_some_and(|(id, _)| id == &request_id)
            {
                *job = None;
            }
            result
        })
        .await
        .map_err(|_| AppError::new("engine", "Не удалось выполнить анализ позиции"))?
    }

    pub(crate) fn cancel(&self, request_id: &str) -> Result<(), AppError> {
        let job = self
            .job
            .lock()
            .map_err(|_| AppError::new("engine", "Анализ недоступен"))?;
        if let Some((id, cancel)) = job.as_ref()
            && id == request_id
        {
            cancel.store(true, Ordering::Relaxed);
        }
        Ok(())
    }
}
#[derive(Serialize)]
pub struct StatisticsState {
    pub accounts: Vec<store::AccountObservation>,
    pub active_account_id: Option<String>,
    pub sync: store::SyncStatus,
    pub engine: engine::EngineQueueStatus,
    pub quarantine: Vec<store::QuarantineRecord>,
}
#[derive(Serialize)]
pub struct GameDetail {
    pub game: StoredGame,
    pub runs: Vec<EngineRun>,
    pub events: Vec<DecisionEvent>,
    pub analyses: std::collections::BTreeMap<String, super::engine_metrics::EngineDetails>,
}
fn database(app: &tauri::AppHandle) -> PathBuf {
    app.state::<Arc<StatisticsRuntime>>().database.clone()
}
fn notify(app: &tauri::AppHandle) {
    let _ = app.emit("statistics-updated", ());
}
fn queue_available(path: &std::path::Path) -> Result<(), AppError> {
    let conn = storage::open(path)?;
    if engine::queue_status(&conn)?.configured {
        let ids = store::games(&conn, None)?
            .into_iter()
            .map(|g| g.id)
            .collect::<Vec<_>>();
        engine::enqueue(&conn, &ids)?;
    }
    Ok(())
}
pub fn install(app: &mut tauri::App, database: PathBuf) -> Result<(), AppError> {
    let conn = storage::open(&database)?;
    engine::recover_jobs(&conn)?;
    drop(conn);
    let runtime = Arc::new(StatisticsRuntime {
        database,
        shutdown: AtomicBool::new(false),
        workers: AtomicUsize::new(0),
        sync_requested: AtomicBool::new(true),
        sync_cancel: AtomicBool::new(false),
        sync_gate: Mutex::new(()),
    });
    app.manage(runtime.clone());
    let sync_app = app.handle().clone();
    let sync_runtime = runtime.clone();
    let sync_activity = RuntimeActivity::acquire(runtime.clone())?;
    std::thread::Builder::new()
        .name("statistics-sync".into())
        .spawn(move || {
            let _activity = sync_activity;
            let mut last = Instant::now() - Duration::from_secs(60);
            let mut identity = None;
            while !sync_runtime.shutdown.load(Ordering::Relaxed) {
                let service = sync_app.state::<LichessService>();
                let current = service
                    .verified_identity()
                    .ok()
                    .flatten()
                    .map(|i| (i.id, i.generation));
                if current != identity {
                    identity = current;
                    sync_runtime.sync_requested.store(true, Ordering::Relaxed);
                }
                if sync_runtime.sync_requested.swap(false, Ordering::Relaxed)
                    || last.elapsed() >= Duration::from_secs(60)
                {
                    if let Ok(_gate) = sync_runtime.sync_gate.lock() {
                        let _ =
                            sync::run(&sync_runtime.database, &service, &sync_runtime.sync_cancel);
                    }
                    let _ = queue_available(&sync_runtime.database);
                    notify(&sync_app);
                    last = Instant::now();
                }
                std::thread::sleep(Duration::from_millis(250));
            }
        })
        .map_err(|e| AppError::new("statistics", e))?;
    let engine_app = app.handle().clone();
    let engine_runtime = runtime.clone();
    let engine_activity = RuntimeActivity::acquire(runtime.clone())?;
    std::thread::Builder::new()
        .name("statistics-engine".into())
        .spawn(move || {
            let _activity = engine_activity;
            let mut queued = Instant::now() - Duration::from_secs(20);
            while !engine_runtime.shutdown.load(Ordering::Relaxed) {
                if queued.elapsed() >= Duration::from_secs(20) {
                    let _ = queue_available(&engine_runtime.database);
                    queued = Instant::now();
                }
                match engine::worker_tick(&engine_runtime.database, &engine_runtime.shutdown) {
                    Ok(true) => notify(&engine_app),
                    Err(_) => {
                        notify(&engine_app);
                        std::thread::sleep(Duration::from_millis(500));
                    }
                    Ok(false) => std::thread::sleep(Duration::from_millis(250)),
                }
            }
        })
        .map_err(|e| AppError::new("statistics", e))?;
    Ok(())
}
/// The first caller owns the close sequence; subsequent close events only stay prevented.
pub fn stop(app: &tauri::AppHandle) -> bool {
    let runtime = app.state::<Arc<StatisticsRuntime>>();
    runtime.sync_cancel.store(true, Ordering::SeqCst);
    !runtime.shutdown.swap(true, Ordering::SeqCst)
}
pub fn idle(app: &tauri::AppHandle) -> bool {
    app.state::<Arc<StatisticsRuntime>>()
        .workers
        .load(Ordering::SeqCst)
        == 0
}
#[tauri::command]
pub async fn statistics_state(
    app: tauri::AppHandle,
    account_id: Option<String>,
) -> Result<StatisticsState, AppError> {
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = storage::open(&path)?;
        let accounts = store::accounts(&conn)?;
        let selected = account_id
            .or(store::active_account(&conn)?.map(|a| a.id))
            .or_else(|| accounts.first().map(|a| a.id.clone()));
        let mut engine = engine::queue_status(&conn)?;
        if let Some(id) = selected.as_deref() {
            let ids = store::games(&conn, Some(id))?
                .into_iter()
                .map(|g| g.id)
                .collect::<std::collections::HashSet<_>>();
            engine.jobs.retain(|j| ids.contains(&j.game_id));
        }
        Ok(StatisticsState {
            active_account_id: store::active_account(&conn)?.map(|a| a.id),
            sync: store::sync_status(&conn, selected.as_deref())?,
            quarantine: store::quarantined(&conn, selected.as_deref())?,
            accounts,
            engine,
        })
    })
    .await
    .map_err(|_| AppError::new("statistics", "Состояние статистики недоступно"))?
}
#[tauri::command]
pub async fn statistics_opening_tables(
    app: tauri::AppHandle,
    filter: StatisticsFilter,
) -> Result<super::opening_summary::OpeningTables, AppError> {
    let _activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = storage::open(&path)?;
        super::opening_summary::tables(&conn, &filter)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Статистика дебютов недоступна"))?
}
#[tauri::command]
pub async fn statistics_openings(
    app: tauri::AppHandle,
    account_id: Option<String>,
    color: String,
) -> Result<super::opening_summary::OpeningSummary, AppError> {
    let _activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = storage::open(&path)?;
        super::opening_summary::query(&conn, account_id.as_deref(), &color)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Статистика дебютов недоступна"))?
}
#[tauri::command]
pub async fn statistics_report(
    app: tauri::AppHandle,
    filter: StatisticsFilter,
    view: Option<String>,
) -> Result<StatisticsReport, AppError> {
    if !matches!(view.as_deref(), None | Some("full" | "practice")) {
        return Err(AppError::new("validation", "Неизвестный вид статистики"));
    }
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let mut report = calculate_report(&path, filter)?;
        if view.as_deref() == Some("practice") {
            report = projection::practice(report);
        }
        projection::compact(&mut report);
        Ok(report)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Не удалось рассчитать статистику"))?
}
fn calculate_report(
    path: &std::path::Path,
    mut filter: StatisticsFilter,
) -> Result<StatisticsReport, AppError> {
    let conn = storage::open(path)?;
    if filter.account_id.is_none() {
        filter.account_id = store::active_account(&conn)?
            .or(store::accounts(&conn)?.into_iter().next())
            .map(|a| a.id);
    }
    let games = store::games(&conn, filter.account_id.as_deref())?;
    let runs = engine::runs(&conn)?;
    use sha2::{Digest, Sha256};
    let mut fingerprint = Sha256::new();
    fingerprint.update(
        serde_json::to_vec(&(&games, &runs, &filter))
            .map_err(|e| AppError::new("statistics", e))?,
    );
    let revision = format!("{:x}", fingerprint.finalize());
    let mut report = query::report(&games, &runs, &filter);
    report.evidence_revision = revision;
    let baselines = match filter.account_id.as_deref() {
        Some(id) => store::rating_snapshots(&conn, id)?
            .into_iter()
            .map(|s| (s.pool, s.rating, s.timestamp_ms))
            .collect::<Vec<_>>(),
        None => Vec::new(),
    };
    query::append_rating_baselines(&mut report, &baselines);
    if let Some(account) = filter
        .account_id
        .as_deref()
        .map(|id| store::account(&conn, id))
        .transpose()?
        .flatten()
    {
        query::append_observation(&mut report, account.t0_ms, store::now_ms());
    }
    Ok(report)
}
#[tauri::command]
pub async fn statistics_evidence(
    app: tauri::AppHandle,
    filter: StatisticsFilter,
    kind: String,
    key: String,
    revision: String,
    offset: usize,
    limit: usize,
) -> Result<serde_json::Value, AppError> {
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let report = calculate_report(&path, filter)?;
        if report.evidence_revision != revision {
            return Err(AppError::new(
                "statistics_changed",
                "Статистика обновилась; откройте список заново",
            ));
        }
        projection::page(&report, &kind, &key, offset, limit)
            .map_err(|e| AppError::new("statistics", e))
    })
    .await
    .map_err(|_| AppError::new("statistics", "Не удалось загрузить случаи"))?
}
#[tauri::command]
pub async fn statistics_game(
    app: tauri::AppHandle,
    id: String,
    account_id: Option<String>,
) -> Result<GameDetail, AppError> {
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = storage::open(&path)?;
        let game = store::games(&conn, account_id.as_deref())?
            .into_iter()
            .find(|g| g.id == id)
            .ok_or_else(|| AppError::new("statistics", "Партия не найдена"))?;
        let runs = engine::runs(&conn)?
            .into_iter()
            .filter(|r| r.game_id == id)
            .collect::<Vec<_>>();
        let events = runs
            .iter()
            .flat_map(|r| metrics::game_metrics(&game, Some(r)).events)
            .collect();
        let analyses = runs
            .iter()
            .map(|run| {
                let filter = StatisticsFilter {
                    account_id: Some(game.account_id.clone()),
                    profile_id: Some(run.profile_id.clone()),
                    variant: Some(game.variant.clone()),
                    include_uncertain: Some(true),
                    ..Default::default()
                };
                (
                    run.id.clone(),
                    query::report(
                        std::slice::from_ref(&game),
                        std::slice::from_ref(run),
                        &filter,
                    )
                    .analysis,
                )
            })
            .collect();
        Ok(GameDetail {
            game,
            runs,
            events,
            analyses,
        })
    })
    .await
    .map_err(|_| AppError::new("statistics", "Не удалось открыть партию"))?
}
#[tauri::command]
pub fn statistics_sync(app: tauri::AppHandle) -> Result<(), AppError> {
    app.state::<Arc<StatisticsRuntime>>()
        .sync_requested
        .store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn statistics_preferences(
    app: tauri::AppHandle,
) -> Result<super::preferences::StatisticsPreferences, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        super::preferences::load(&storage::open(&path)?)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Настройки статистики недоступны"))?
}
#[tauri::command]
pub async fn statistics_preferences_save(
    app: tauri::AppHandle,
    preferences: super::preferences::StatisticsPreferences,
) -> Result<super::preferences::StatisticsPreferences, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let preferences = super::preferences::save(&storage::open(&path)?, preferences)?;
        notify(&handle);
        Ok(preferences)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Не удалось сохранить настройки статистики"))?
}
#[tauri::command]
pub async fn statistics_reset(
    app: tauri::AppHandle,
    account_id: String,
) -> Result<super::preferences::ResetResult, AppError> {
    let activity = command_activity(&app)?;
    let runtime = app.state::<Arc<StatisticsRuntime>>().inner().clone();
    // Stop an in-flight export at its next cancellation check (HTTP has a 10s timeout).
    runtime.sync_cancel.store(true, Ordering::SeqCst);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _activity = activity;
        let _gate = runtime
            .sync_gate
            .lock()
            .map_err(|_| AppError::new("state", "Синхронизация недоступна"))?;
        if runtime.shutdown.load(Ordering::SeqCst) {
            return Err(AppError::new("cancelled", "ChessPush закрывается"));
        }
        let result = storage::open(&runtime.database)
            .and_then(|conn| super::preferences::reset(&conn, &account_id, store::now_ms()));
        if !runtime.shutdown.load(Ordering::SeqCst) {
            runtime.sync_cancel.store(false, Ordering::SeqCst);
        }
        runtime.sync_requested.store(true, Ordering::Relaxed);
        let result = result?;
        let _ = handle.emit("statistics-reset", &result);
        notify(&handle);
        Ok(result)
    })
    .await
    .map_err(|_| AppError::new("statistics", "Не удалось сбросить статистику"))?
}

#[tauri::command]
pub async fn statistics_engine_identity(
    app: tauri::AppHandle,
) -> Result<Option<engine::EngineIdentity>, AppError> {
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || engine::saved_identity(&storage::open(&path)?))
        .await
        .map_err(|_| AppError::new("engine", "Настройки недоступны"))?
}
#[tauri::command]
pub async fn statistics_engine_config(
    app: tauri::AppHandle,
) -> Result<engine::EngineConfig, AppError> {
    let path = database(&app);
    tauri::async_runtime::spawn_blocking(move || engine::configuration(&storage::open(&path)?))
        .await
        .map_err(|_| AppError::new("engine", "Настройки недоступны"))?
}
#[tauri::command]
pub async fn statistics_engine_validate(
    app: tauri::AppHandle,
    config: engine::EngineConfig,
) -> Result<String, AppError> {
    let activity = command_activity(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        if activity.0.shutdown.load(Ordering::SeqCst) {
            return Err(AppError::new("cancelled", "ChessPush закрывается"));
        }
        let _activity = activity;
        engine::validate_config(&config).map(|i| i.name)
    })
    .await
    .map_err(|_| AppError::new("engine", "Движок недоступен"))?
}
#[tauri::command]
pub async fn statistics_engine_save(
    app: tauri::AppHandle,
    config: engine::EngineConfig,
) -> Result<String, AppError> {
    let activity = command_activity(&app)?;
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if activity.0.shutdown.load(Ordering::SeqCst) {
            return Err(AppError::new("cancelled", "ChessPush закрывается"));
        }
        let _activity = activity;
        let conn = storage::open(&path)?;
        if config.path.trim().is_empty() {
            return Err(AppError::new(
                "engine",
                "Укажите исполняемый файл Stockfish",
            ));
        }
        let identity = engine::save_configuration(&conn, &config)?;
        let _ = handle.emit("engine-configured", &identity);
        queue_available(&path)?;
        notify(&handle);
        Ok(identity.name)
    })
    .await
    .map_err(|_| AppError::new("engine", "Не удалось сохранить движок"))?
}
#[tauri::command]
pub async fn statistics_engine_enqueue(
    app: tauri::AppHandle,
    game_ids: Vec<String>,
) -> Result<usize, AppError> {
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let n = engine::enqueue_force(&storage::open(&path)?, &game_ids)?;
        notify(&handle);
        Ok(n)
    })
    .await
    .map_err(|_| AppError::new("engine", "Очередь недоступна"))?
}
#[tauri::command]
pub async fn statistics_engine_pause(app: tauri::AppHandle, paused: bool) -> Result<(), AppError> {
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine::set_paused(&storage::open(&path)?, paused)?;
        notify(&handle);
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("engine", "Очередь недоступна"))?
}
#[tauri::command]
pub async fn statistics_engine_cancel(app: tauri::AppHandle, job_id: i64) -> Result<(), AppError> {
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        engine::cancel_job(&storage::open(&path)?, job_id)?;
        notify(&handle);
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("engine", "Очередь недоступна"))?
}

#[tauri::command]
pub async fn statistics_quarantine_retry(
    app: tauri::AppHandle,
    account_id: String,
    id: String,
) -> Result<(), AppError> {
    let path = database(&app);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store::retry_quarantined(&storage::open(&path)?, &account_id, &id, store::now_ms())?;
        handle
            .state::<Arc<StatisticsRuntime>>()
            .sync_requested
            .store(true, Ordering::Relaxed);
        notify(&handle);
        Ok(())
    })
    .await
    .map_err(|_| AppError::new("statistics", "Повторная загрузка недоступна"))?
}

#[cfg(test)]
mod shutdown_tests {
    use super::*;
    fn runtime() -> Arc<StatisticsRuntime> {
        Arc::new(StatisticsRuntime {
            database: PathBuf::new(),
            shutdown: AtomicBool::new(false),
            workers: AtomicUsize::new(0),
            sync_requested: AtomicBool::new(false),
            sync_cancel: AtomicBool::new(false),
            sync_gate: Mutex::new(()),
        })
    }
    #[test]
    fn activity_is_counted_before_dispatch_and_shutdown_rejects_new_tasks() {
        let runtime = runtime();
        let activity = RuntimeActivity::acquire(runtime.clone()).unwrap();
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 1);
        runtime.shutdown.store(true, Ordering::SeqCst);
        assert!(RuntimeActivity::acquire(runtime.clone()).is_err());
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 1);
        drop(activity);
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 0);
    }
    #[test]
    fn activity_is_released_for_a_dropped_dispatch_closure() {
        let runtime = runtime();
        let activity = RuntimeActivity::acquire(runtime.clone()).unwrap();
        let task = move || {
            let _activity = activity;
        };
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 1);
        drop(task);
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 0);
    }
    #[test]
    fn activity_is_released_when_the_worker_panics() {
        let runtime = runtime();
        let activity = RuntimeActivity::acquire(runtime.clone()).unwrap();
        let result = std::panic::catch_unwind(move || {
            let _activity = activity;
            panic!("simulated owned worker failure");
        });
        assert!(result.is_err());
        assert_eq!(runtime.workers.load(Ordering::SeqCst), 0);
    }
}
