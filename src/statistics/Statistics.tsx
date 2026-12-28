import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorMessage } from "../api";
import type { AccountStatus } from "../lichess";
import type { DocumentPosition } from "../knowledge/types";
import type { RepertoireAddress } from "../gameGraph/GameGraph";
import type { KnowledgeTarget } from "../knowledge/Knowledge";
import type { ReviewTarget } from "../review/api";
import { BoardView } from "./BoardView";
import { getGame, requestSync, type Filter, type GameDetail } from "./api";
import {
  getOpeningTables,
  openingId,
  openingTitle,
  type Summaries,
  type OpeningSummaryRow,
} from "./openingSummary";
import { OpeningTables } from "./OpeningTables";
import { icon, Side } from "./ResultsBar";
import "./statistics.css";
import "./simpleStatistics.css";

const GameGraph = lazy(() =>
  import("../gameGraph/GameGraph").then((module) => ({
    default: module.GameGraph,
  })),
);
type Section = "openings" | "graph";
const sectionOf = (section?: string): Section =>
  section === "graph" ? "graph" : "openings";
function savedFilter(): Filter {
  try {
    const value = JSON.parse(
      localStorage.getItem("chesspush.practice.filters.v1") ?? "null",
    );
    if (value && typeof value === "object")
      return {
        account_id:
          typeof value.account_id === "string" ? value.account_id : null,
        color: value.color === "black" ? "black" : "white",
        variant: "standard",
      };
  } catch {
    /* Preferences never affect stored games. */
  }
  return { color: "white", variant: "standard" };
}

export function Statistics({
  active,
  account,
  onAuthenticate,
  busy,
  initialSection,
  sectionRequest,
  onNavigateSection,
  onOpenRepertoire,
  onOpenKnowledge,
  onOpenGameReview,
  openPositionRequest,
  onPositionRequestHandled,
  openGameRequest,
  onContextChange,
  onExternalGameClose,
}: {
  active: boolean;
  account: AccountStatus;
  onAuthenticate: () => void;
  busy: boolean;
  initialSection?: string;
  sectionRequest?: number;
  onNavigateSection?: (section: string) => void;
  onOpenSettings?: (section?: string) => void;
  onOpenRepertoire?: (address: RepertoireAddress) => void;
  onOpenKnowledge?: (target: KnowledgeTarget) => void;
  onOpenGameReview?: (target: ReviewTarget) => void;
  openGameRequest?: {
    id: string;
    ply?: number;
    runId?: string;
    requestId?: number;
    accountId?: string;
    returnTo?: "home";
  };
  onExternalGameClose?: () => void;
  openPositionRequest?: DocumentPosition;
  onPositionRequestHandled?: () => void;
  onContextChange?: (context: {
    section: string;
    label: string;
    gameId?: string;
    ply?: number;
    runId?: string;
    accountId?: string;
  }) => void;
}) {
  const [tab, setTab] = useState<Section>(() => sectionOf(initialSection));
  const [filter, setFilter] = useState<Filter>(savedFilter);
  const color = filter.color === "black" ? "black" : "white";
  const [snapshot, setSnapshot] = useState<Summaries | null>(null);
  const [both, setBoth] = useState(true);
  const [period, setPeriod] = useState(0);
  const [snapshotKey, setSnapshotKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [generation, refresh] = useReducer((value) => value + 1, 0);
  const [openingSelection, setOpeningSelection] = useState<Pick<
    OpeningSummaryRow,
    "eco" | "name" | "color"
  > | null>(null);
  const [detail, setDetail] = useState<GameDetail | null>(null);
  const [initialPly, setInitialPly] = useState(0);
  const [initialRunId, setInitialRunId] = useState("");
  const gameRequest = useRef(0);
  const returnScroll = useRef(0);
  const externalGame = useRef(false);
  const graphLabel = useRef("Граф партий");
  const contextCallback = useRef(onContextChange);
  contextCallback.current = onContextChange;
  const positionHandledCallback = useRef(onPositionRequestHandled);
  positionHandledCallback.current = onPositionRequestHandled;
  const queryKey = JSON.stringify([
    filter.account_id ?? null,
    filter.speed,
    filter.since_ms,
  ]);
  const summaries = snapshotKey === queryKey ? snapshot : null;
  const summary = summaries?.[color] ?? null;
  const accountId = filter.account_id ?? summary?.selected_account_id ?? null;

  useEffect(() => {
    try {
      localStorage.setItem(
        "chesspush.practice.filters.v1",
        JSON.stringify({
          account_id: filter.account_id ?? null,
          color,
          variant: "standard",
        }),
      );
    } catch {
      /* Preview storage may be unavailable. */
    }
  }, [filter.account_id, color]);
  useEffect(() => {
    setTab(sectionOf(initialSection));
    gameRequest.current++;
    setDetail(null);
  }, [initialSection, sectionRequest]);
  useEffect(() => {
    if (openPositionRequest) {
      setTab("graph");
      setPeriod(0);
      setOpeningSelection(null);
      setFilter((previous) => ({
        account_id: previous.account_id,
        color: previous.color ?? "white",
        variant: "standard",
      }));
    }
  }, [openPositionRequest]);
  useEffect(() => {
    if (active) refresh();
  }, [active]);
  useEffect(() => {
    if (!active || !isTauri()) return;
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    for (const event of ["statistics-updated", "knowledge-updated"]) {
      void listen(event, () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 150);
      })
        .then((stop) => {
          if (disposed) stop();
          else unlisteners.push(stop);
        })
        .catch(() => {});
    }
    const fallback = setInterval(refresh, 60000);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(fallback);
      unlisteners.forEach((stop) => stop());
    };
  }, [active]);
  useEffect(() => {
    if (!active || !isTauri()) return;
    let disposed = false;
    setLoading(true);
    void getOpeningTables({
      account_id: filter.account_id,
      speed: filter.speed,
      since_ms: filter.since_ms,
    })
      .then((tables) => {
        if (!disposed) {
          setSnapshot(tables);
          setSnapshotKey(queryKey);
          setError("");
        }
      })
      .catch((reason) => {
        if (!disposed) setError(errorMessage(reason));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [
    active,
    account.id,
    account.status,
    filter.account_id,
    generation,
    queryKey,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<{ account_id: string }>("statistics-reset", ({ payload }) => {
      if (accountId && payload.account_id !== accountId) return;
      gameRequest.current++;
      setDetail(null);
      setPeriod(0);
      setOpeningSelection(null);
      setFilter((previous) => ({
        account_id: previous.account_id,
        color: previous.color ?? "white",
        variant: "standard",
        line: [],
      }));
      setSnapshot(null);
      refresh();
    })
      .then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      stop?.();
    };
  }, [accountId]);

  function closeGame(returnToSource = true) {
    gameRequest.current++;
    setDetail(null);
    if (detail)
      requestAnimationFrame(() =>
        window.scrollTo({ top: returnScroll.current }),
      );
    if (returnToSource && externalGame.current) onExternalGameClose?.();
    else if (returnToSource && detail)
      contextCallback.current?.({
        section: tab,
        label: tab === "graph" ? graphLabel.current : "Дебюты",
      });
    externalGame.current = false;
  }
  async function openGame(
    id: string,
    ply = 0,
    runId?: string,
    explicitAccount?: string,
    external = false,
  ) {
    const request = ++gameRequest.current;
    returnScroll.current = window.scrollY;
    setError("");
    try {
      const game = await getGame(id, explicitAccount ?? accountId);
      if (request !== gameRequest.current) return;
      if (runId && !game.runs.some((run) => run.id === runId))
        throw new Error("Результат анализа устарел; обновите статистику");
      externalGame.current = external;
      setDetail(game);
      setInitialPly(ply);
      setInitialRunId(runId ?? game.runs[0]?.id ?? "");
      contextCallback.current?.({
        section: tab,
        label: `${game.game.white.name} — ${game.game.black.name}`,
        gameId: id,
        ply,
        runId,
        accountId: game.game.account_id,
      });
      window.scrollTo({ top: 0 });
    } catch (reason) {
      if (request === gameRequest.current) setError(errorMessage(reason));
    }
  }
  useEffect(() => {
    if (openGameRequest)
      void openGame(
        openGameRequest.id,
        openGameRequest.ply,
        openGameRequest.runId,
        openGameRequest.accountId,
        openGameRequest.returnTo === "home",
      );
  }, [openGameRequest]);
  const handleGraphContext = useCallback((label: string) => {
    graphLabel.current = label;
    contextCallback.current?.({ section: "graph", label });
  }, []);
  const handlePositionHandled = useCallback(() => {
    setFilter((previous) =>
      previous.line == null && previous.position_key == null
        ? previous
        : { ...previous, line: undefined, position_key: undefined },
    );
    positionHandledCallback.current?.();
  }, []);
  function navigate(section: Section) {
    setTab(section);
    closeGame(false);
    onNavigateSection?.(section);
    contextCallback.current?.({
      section,
      label: section === "graph" ? "Граф партий" : "Дебюты",
    });
  }
  function changeCohort(next: Filter) {
    setOpeningSelection(null);
    setFilter((previous) => ({
      ...previous,
      ...next,
      position_key: undefined,
      line: [],
    }));
    closeGame(false);
  }
  function chooseColor(next: "white" | "black" | "") {
    if (tab === "openings") setBoth(!next);
    if (next && next !== color) changeCohort({ color: next });
  }
  function openOpening(row: OpeningSummaryRow) {
    setOpeningSelection({ eco: row.eco, name: row.name, color: row.color });
    setFilter((previous) => ({
      ...previous,
      color: row.color,
      line: row.graph_line ?? [],
      position_key: undefined,
    }));
    navigate("graph");
  }
  const selectionId = openingSelection ? openingId(openingSelection) : "";
  const group = summary?.rows.find((row) => openingId(row) === selectionId);
  const shownSide = tab === "openings" && both ? "" : color;
  return (
    <main
      className={
        "statistics simple-statistics" + (detail ? " with-detail" : "")
      }
      hidden={!active}
      aria-busy={loading}
    >
      {!detail && (
        <div className="simple-statistics-toolbar">
          <h1>Статистика</h1>
          <div className="stats-tabs" role="tablist" aria-label="Статистика">
            {(
              [
                ["openings", "Дебюты"],
                ["graph", "Граф партий"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                className={tab === id ? "active" : ""}
                aria-selected={tab === id}
                onClick={() => navigate(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="simple-statistics-controls">
            {summary && summary.accounts.length > 1 && (
              <select
                aria-label="Аккаунт статистики"
                value={accountId ?? ""}
                onChange={(event) => {
                  changeCohort({ account_id: event.target.value });
                }}
              >
                {summary.accounts.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.username}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Период"
              value={period}
              onChange={(e) => {
                const days = Number(e.target.value);
                setPeriod(days);
                changeCohort({
                  since_ms: days ? Date.now() - days * 86400000 : undefined,
                });
              }}
            >
              <option value={0}>Всё время</option>
              {[7, 30, 90, 365].map((days) => (
                <option key={days} value={days}>
                  {days} дней
                </option>
              ))}
            </select>
            <select
              aria-label="Контроль"
              value={filter.speed ?? ""}
              onChange={(e) =>
                changeCohort({ speed: e.target.value || undefined })
              }
            >
              <option value="">Все контроли</option>
              <option value="ultraBullet">Ультрапуля</option>
              <option value="bullet">Пуля</option>
              <option value="blitz">Блиц</option>
              <option value="rapid">Рапид</option>
              <option value="classical">Классика</option>
              <option value="correspondence">По переписке</option>
            </select>
            <div className="simple-statistics-side" aria-label="Цвет фигур">
              {tab === "openings" && (
                <button
                  aria-pressed={!shownSide}
                  onClick={() => chooseColor("")}
                >
                  Оба цвета
                </button>
              )}
              {(["white", "black"] as const).map((side, i) => (
                <button
                  key={side}
                  aria-label={i ? "Чёрными" : "Белыми"}
                  title={i ? "Чёрными" : "Белыми"}
                  aria-pressed={shownSide === side}
                  onClick={() => chooseColor(side)}
                >
                  <Side color={side} />
                  <span>{i ? "Чёрными" : "Белыми"}</span>
                </button>
              ))}
            </div>
            <button
              aria-label="Обновить"
              title="Обновить"
              disabled={
                busy || loading || account.status !== "connected" || !isTauri()
              }
              onClick={() => {
                setError("");
                void requestSync()
                  .then(refresh)
                  .catch((reason) => setError(errorMessage(reason)));
              }}
            >
              {icon("Reload", 18)}
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
          <button onClick={refresh}>Повторить</button>
        </div>
      )}
      {detail ? (
        <BoardView
          game={detail.game}
          runs={detail.runs}
          events={detail.events}
          analyses={detail.analyses}
          initialPly={initialPly}
          preferredRunId={initialRunId}
          onClose={() => closeGame()}
          onPositionChange={(ply, runId) =>
            contextCallback.current?.({
              section: tab,
              label: `${detail.game.white.name} — ${detail.game.black.name}`,
              gameId: detail.game.id,
              ply,
              runId,
              accountId: detail.game.account_id,
            })
          }
        />
      ) : null}
      {!isTauri() ? (
        <div className="stats-empty">
          Статистика доступна в приложении ChessPush
        </div>
      ) : (
        <>
          <div
            className="statistics-content"
            hidden={tab !== "openings" || !!detail}
          >
            <OpeningTables
              side={both ? "" : color}
              summaries={summaries}
              loading={loading}
              busy={busy}
              onAuthenticate={onAuthenticate}
              onOpenOpening={openOpening}
              contextKey={queryKey}
            />
          </div>

          {tab === "graph" && (
            <div className="statistics-content" hidden={Boolean(detail)}>
              <Suspense
                fallback={<div className="stats-empty">Загрузка графа…</div>}
              >
                {summary ? (
                  <GameGraph
                    openingSelector={
                      <select
                        aria-label="Дебют графа"
                        value={selectionId}
                        onChange={(e) => {
                          const row = summary.rows.find(
                            (r) => openingId(r) === e.target.value,
                          );
                          if (row) openOpening(row);
                          else changeCohort({});
                        }}
                      >
                        <option value="">
                          Все дебюты · {summary.total_games}
                        </option>
                        {openingSelection && !group && (
                          <option value={selectionId}>
                            {openingTitle(openingSelection)} · 0
                          </option>
                        )}
                        {summary.rows.map((r) => (
                          <option key={openingId(r)} value={openingId(r)}>
                            {r.eco} {openingTitle(r)} · {r.games}
                          </option>
                        ))}
                      </select>
                    }
                    grouped={!!openingSelection}
                    filter={{
                      ...filter,
                      color,
                      account_id: accountId,
                      game_ids: openingSelection
                        ? (group?.game_ids ?? [])
                        : undefined,
                    }}
                    generation={String(generation)}
                    onOpenGame={
                      onOpenGameReview
                        ? (gameId, ply, revision, sourceAccount) =>
                            onOpenGameReview({
                              gameId,
                              ply,
                              revision,
                              accountId: sourceAccount,
                            })
                        : (id, ply, _revision, sourceAccount) =>
                            void openGame(id, ply, undefined, sourceAccount)
                    }
                    onOpenRepertoire={onOpenRepertoire}
                    onOpenKnowledge={onOpenKnowledge}
                    openPositionRequest={openPositionRequest}
                    onPositionRequestHandled={handlePositionHandled}
                    onContextChange={handleGraphContext}
                  />
                ) : (
                  <div className="stats-empty">Загрузка партий…</div>
                )}
              </Suspense>
            </div>
          )}
        </>
      )}
    </main>
  );
}
