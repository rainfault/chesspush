import { useEffect, useReducer, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorMessage } from "../api";
import {
  KnowledgeEditor,
  type KnowledgeEditorActions,
} from "../knowledge/KnowledgeEditor";
import type { KnowledgeTarget } from "../knowledge/Knowledge";
import type {
  DocumentNavigation,
  DocumentPosition,
  KnowledgeDocument,
} from "../knowledge/types";
import {
  enqueue,
  getState,
  pauseAnalysis,
  type StatisticsState,
} from "../statistics/api";
import { ReviewEngine } from "./ReviewEngine";
import {
  overview,
  sourceFor,
  type Target,
  type Example,
} from "../practice/api";
import { analysisLabel, saveReviewKnowledge, type OpenReview } from "./api";
const date = (value: number | null) =>
  value == null
    ? "—"
    : new Date(value).toLocaleString("ru-RU", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
const speedLabel = (value: string) =>
  (
    ({
      bullet: "Bullet",
      blitz: "Blitz",
      rapid: "Rapid",
      classical: "Classical",
      correspondence: "Переписка",
    }) as Record<string, string>
  )[value] ?? value;
const statusClass = (value: string) =>
  value.endsWith("failed")
    ? "failed"
    : value === "succeeded"
      ? "done"
      : value === "running"
        ? "running"
        : "";
export function ReviewTree({
  active,
  review,
  address,
  onClose,
  onOpenGraph,
  onOpenKnowledge,
  onSettings,
  onPractice,
  unlocked,
}: {
  active: boolean;
  review: OpenReview;
  address: { chapterId: string; nodeId: string };
  onClose: () => void;
  onOpenGraph: (position: DocumentPosition) => void;
  onOpenKnowledge: (target: KnowledgeTarget) => void;
  onSettings: () => void;
  onPractice?: (target: Target) => void;
  unlocked: boolean;
}) {
  const [opened, setOpened] = useState(review);
  const [busy, setBusy] = useState(false);
  const [generation, refresh] = useReducer((n) => n + 1, 0);
  const [error, setError] = useState("");
  const [engineState, setEngineState] = useState<StatisticsState | null>(null);
  const [moments, setMoments] = useState<Example[]>([]);
  const [extraction, setExtraction] = useState<{
    document: KnowledgeDocument;
    position: DocumentNavigation;
  } | null>(null);
  useEffect(() => {
    if (!active || !isTauri()) return;
    let disposed = false;
    const stops: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void getState(opened.game.account_id)
          .then((value) => {
            if (!disposed) setEngineState(value);
          })
          .catch((reason) => {
            if (!disposed) setError(errorMessage(reason));
          });
      }, 180);
    };
    update();
    for (const event of [
      "statistics-updated",
      "game-review-updated",
      "knowledge-updated",
    ]) {
      void listen(event, update)
        .then((stop) => {
          if (disposed) stop();
          else stops.push(stop);
        })
        .catch((reason) => {
          if (!disposed) setError(errorMessage(reason));
        });
    }
    const fallback = setInterval(update, 15_000);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(fallback);
      stops.forEach((stop) => stop());
    };
  }, [active, opened.game.account_id, generation]);
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      refresh();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }
  const jobs = engineState?.engine.jobs ?? [];
  const currentJob = opened
    ? jobs.find(
        (job) =>
          job.game_id === opened.game.id &&
          job.profile_id === engineState?.engine.identity?.profile_id,
      )
    : null;
  const currentAnalysisStatus = engineState
    ? !engineState.engine.configured
      ? "not_configured"
      : (currentJob?.state ?? opened?.analysis_status ?? "not_queued")
    : (opened?.analysis_status ?? "not_queued");
  useEffect(() => {
    let disposed = false;
    setMoments([]);
    if (unlocked && active && opened && currentAnalysisStatus === "succeeded") {
      void overview({
        account_id: opened.game.account_id,
        game_id: opened.game.id,
      })
        .then((data) => {
          if (!disposed) setMoments(data.suggestions);
        })
        .catch((reason) => {
          if (!disposed) setError(errorMessage(reason));
        });
    }
    return () => {
      disposed = true;
    };
  }, [
    active,
    opened?.game.id,
    opened?.game.account_id,
    opened?.game.movetext_revision,
    currentAnalysisStatus,
    engineState?.engine.identity?.profile_id,
  ]);
  const toolbar = (actions: KnowledgeEditorActions) => (
    <>
      <button
        disabled={actions.busy || busy || !actions.navigation}
        onClick={() =>
          actions.commit((document, position) =>
            setExtraction({ document, position }),
          )
        }
      >
        Сохранить знание
      </button>
    </>
  );

  return (
    <div className="game-review-page" hidden={!active}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <KnowledgeEditor
        active={active}
        documentKind="analysis"
        documentId={opened.document.id}
        initialChapterId={address.chapterId}
        initialNodeId={address.nodeId}
        closeLabel="К разбору"
        onClose={onClose}
        onSaved={() => refresh()}
        onDocumentChange={(document) =>
          setOpened((previous) =>
            previous && previous.document.id === document.id
              ? { ...previous, document }
              : previous,
          )
        }
        onNavigatePosition={onOpenGraph}
        toolbar={toolbar}
        sidePanel={(actions) => (
          <>
            <div className="review-source" aria-label="Исходная партия">
              <span>
                {opened.game.white.name} — {opened.game.black.name}
              </span>
              <span>
                {opened.game.result} · {speedLabel(opened.game.speed)} ·{" "}
                {date(opened.game.started_at_ms)}
              </span>
            </div>
            {onPractice && (
              <div className="practice-links">
                <button
                  disabled={actions.busy || !actions.navigation}
                  onClick={() =>
                    actions.commit((_, position) =>
                      onPractice({
                        exercises: [
                          {
                            source: sourceFor(position, opened),
                            mode: "move",
                          },
                        ],
                      }),
                    )
                  }
                >
                  Решить заново
                </button>
                {moments.length > 0 && (
                  <button
                    disabled={actions.busy}
                    onClick={() =>
                      actions.commit(() =>
                        onPractice({
                          exercises: moments.map(({ source }) => ({
                            source,
                            mode: "move",
                          })),
                        }),
                      )
                    }
                  >
                    Моменты · {moments.length}
                  </button>
                )}
              </div>
            )}
            {unlocked && (
              <>
                <ReviewEngine
                  document={actions.document}
                  navigation={actions.navigation}
                  active={active}
                  onSettings={onSettings}
                  onPlay={actions.playMove}
                  busy={actions.busy}
                  profileKey={engineState?.engine.identity?.profile_id}
                />
                <div
                  className="review-game-analysis"
                  aria-label="Состояние анализа партии"
                >
                  <span className={statusClass(currentAnalysisStatus)}>
                    {analysisLabel(currentAnalysisStatus)}
                    {currentJob?.state === "running"
                      ? ` ${currentJob.progress}/${currentJob.total}`
                      : ""}
                  </span>
                  {currentJob?.last_error && (
                    <span role="alert">{currentJob.last_error}</span>
                  )}
                  {!engineState?.engine.configured ? (
                    <button onClick={onSettings}>Настроить движок</button>
                  ) : (
                    <button
                      disabled={
                        busy ||
                        currentJob?.state === "running" ||
                        currentJob?.state === "queued"
                      }
                      onClick={() => void run(() => enqueue([opened.game.id]))}
                    >
                      Анализировать партию
                    </button>
                  )}
                </div>
                <button
                  onClick={() =>
                    void run(() => pauseAnalysis(!engineState?.engine.paused))
                  }
                >
                  {engineState?.engine.paused
                    ? "Продолжить анализ"
                    : "Пауза анализа"}
                </button>
              </>
            )}
          </>
        )}
      />
      {extraction && (
        <SaveKnowledgeDialog
          value={extraction}
          onClose={() => setExtraction(null)}
          onSaved={(document) => {
            setExtraction(null);
            onOpenKnowledge({ documentId: document.id, requestId: Date.now() });
          }}
        />
      )}
    </div>
  );
}

function SaveKnowledgeDialog({
  value,
  onClose,
  onSaved,
}: {
  value: { document: KnowledgeDocument; position: DocumentNavigation };
  onClose: () => void;
  onSaved: (document: KnowledgeDocument) => void;
}) {
  const [title, setTitle] = useState(`${value.document.title} · Позиция`);
  const [scope, setScope] = useState<"position" | "branch" | "game">("branch");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => {
      dialog.current?.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="review-save-dialog"
      aria-labelledby="review-save-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="review-save-title">Сохранить знание</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          void saveReviewKnowledge(
            value.document.id,
            value.document.revision,
            value.position.chapter_id,
            value.position.node_id,
            title,
            scope,
          )
            .then(onSaved)
            .catch((reason) => setError(errorMessage(reason)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Название
          <input
            autoFocus
            aria-label="Название сохраняемого знания"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={200}
            disabled={busy}
          />
        </label>
        <label>
          Материал
          <select
            aria-label="Материал знания"
            value={scope}
            onChange={(event) => setScope(event.target.value as typeof scope)}
            disabled={busy}
          >
            <option value="position">Текущая позиция</option>
            <option value="branch">Позиция с вариантами</option>
            <option value="game">Весь разбор партии</option>
          </select>
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !title.trim()}
          >
            {busy ? "Сохраняется…" : "Сохранить знание"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
