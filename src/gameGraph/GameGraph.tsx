import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { SquareName } from "chessops/types";
import { ChessBoard } from "../chess/ChessBoard";
import { uciInput } from "../chess/boardInput";
import type { Filter } from "../statistics/api";
import { icon, percent, ResultsBar } from "../statistics/ResultsBar";
import type { DocumentPosition, KnowledgeLink } from "../knowledge/types";
import type { GraphEdge, GraphKnowledgeReference } from "./api";
import { chosenContinuation, type Route } from "./navigation";
import { knowledgeLinks, useGraph } from "./useGraph";
import { GraphGames, type OpenGame } from "./GraphGames";
import "./graph.css";

export interface RepertoireAddress {
  documentId?: string;
  chapterId?: string;
  nodeId?: string;
  initialFen?: string;
  initialLinks?: KnowledgeLink[];
}
interface Props {
  filter: Filter;
  generation: string;
  grouped: boolean;
  openingSelector: ReactNode;
  onOpenGame: OpenGame;
  onOpenRepertoire?: (address: RepertoireAddress) => void;
  onOpenKnowledge?: (address: RepertoireAddress) => void;
  onContextChange?: (label: string) => void;
  openPositionRequest?: DocumentPosition;
  onPositionRequestHandled?: () => void;
}

const pieceRoles: Record<string, string> = {
  N: "knight",
  B: "bishop",
  R: "rook",
  Q: "queen",
  K: "king",
};
function MoveLabel({ san, color }: { san: string; color: string }) {
  const named = pieceRoles[san[0]];
  const role = named ?? (san.startsWith("O-O") ? "king" : "pawn");
  return (
    <>
      <span
        className="move-piece cg-wrap"
        aria-hidden
        ref={(el) => {
          if (el) {
            const piece = document.createElement("piece");
            piece.className = `${color} ${role}`;
            el.replaceChildren(piece);
          }
        }}
      />
      <span>{named ? san.slice(1) : san}</span>
    </>
  );
}
const title = (e: GraphEdge) =>
  `${e.san}; уникальных партий ${e.games}; посещений ${e.visits}; частота ${percent(e.frequency)}; победы ${e.wins}, ничьи ${e.draws}, поражения ${e.losses}${e.prepared.length ? "; в репертуаре" : ""}${e.knowledge_count ? `; знаний ${e.knowledge_count}` : ""}`;
const arrow = (uci: string, brush: string): DrawShape => ({
  orig: uci.slice(0, 2) as SquareName,
  dest: uci.slice(2, 4) as SquareName,
  brush,
});

export function GameGraph(props: Props) {
  const { onOpenGame, onOpenKnowledge, onOpenRepertoire, onContextChange } =
    props;
  const {
    history,
    route,
    routeKey,
    scope,
    navigate,
    ordered,
    projection,
    pending,
    session,
    painted,
    paint,
    loading,
    error,
    refresh,
    hydrated,
    includeKnowledge,
    setIncludeKnowledge,
    arrows,
    setArrows,
    allPaths,
    setAllPaths,
  } = useGraph(props);
  const [choice, choose] = useState<GraphEdge | null>(null);
  const [hover, point] = useState<{ uci: string; reply?: string } | null>(null);
  const [square, select] = useState<SquareName | null>(null);
  const workspace = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const selected = projection?.selected;
  const turn = session.position.turn;
  const references = choice?.knowledge ?? selected?.knowledge ?? [];
  const count =
    choice?.knowledge_count ?? selected?.knowledge_count ?? references.length;
  const firstLevel = () =>
    Array.from(
      workspace.current?.querySelectorAll<HTMLButtonElement>(
        ".branch-node[data-level='1']",
      ) ?? [],
    );
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    select(null);
    point(null);
    choose(null);
  }, [routeKey]);
  useEffect(() => {
    if (!projection || pending) return;
    onContextChange?.(
      projection.path_nodes
        .slice(1)
        .map((n) => n.san)
        .filter(Boolean)
        .join(" ") || "Начальная позиция",
    );
    rail.current
      ?.querySelector<HTMLElement>("[aria-current='step']")
      ?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
    if (keyboard.current) {
      (firstLevel()[0] ?? workspace.current)?.focus({ preventScroll: true });
      keyboard.current = false;
    }
  }, [projection, pending, onContextChange]);
  const go = (next: Route, focus = false) => {
    keyboard.current = focus;
    point(null);
    select(null);
    choose(null);
    navigate(next);
  };
  const seek = (ply: number, focus = false) =>
    go({ initialFen: route.initialFen, line: route.line.slice(0, ply) }, focus);
  const follow = (edge: GraphEdge, reply?: GraphEdge, focus = false) => {
    if (!pending)
      go(
        {
          initialFen: route.initialFen,
          line: [...route.line, edge.uci, ...(reply ? [reply.uci] : [])],
          positionKey: reply?.to ?? edge.to,
        },
        focus,
      );
  };
  const forward = (focus = false) => {
    const next = chosenContinuation(history);
    if (next && ordered.some((edge) => edge.uci === next.line.at(-1)))
      go(next, focus);
    else if (ordered.length) follow(ordered[0], undefined, focus);
  };
  const keys = (e: React.KeyboardEvent<HTMLElement>) => {
    if (
      pending ||
      e.defaultPrevented ||
      (e.target as HTMLElement).closest(
        "input,select,textarea,[contenteditable=true],[role=dialog]",
      )
    )
      return;
    if (e.key === "ArrowLeft" && route.line.length) seek(-1, true);
    else if (e.key === "ArrowRight") forward(true);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const nodes = firstLevel();
      const i = nodes.indexOf(document.activeElement as HTMLButtonElement);
      nodes[
        (i + (e.key === "ArrowDown" ? 1 : nodes.length - 1)) % nodes.length
      ]?.focus();
    } else return;
    e.preventDefault();
  };
  const openKnowledge = (ref: GraphKnowledgeReference) =>
    onOpenKnowledge?.({
      documentId: ref.document_id,
      chapterId: ref.chapter_id,
      nodeId: ref.node_id,
    });
  const showKnowledge = (e: GraphEdge) => {
    if (e.knowledge?.length === 1 && onOpenKnowledge)
      openKnowledge(e.knowledge[0]);
    else choose(e);
  };
  const hints: DrawShape[] = pending
    ? []
    : hover
      ? [
          arrow(hover.uci, "green"),
          ...(hover.reply ? [arrow(hover.reply, "blue")] : []),
        ]
      : square
        ? ordered
            .filter((e) => e.uci.startsWith(square))
            .map((e) => ({
              orig: e.uci.slice(2, 4) as SquareName,
              brush: "blue",
            }))
        : arrows
          ? ordered
              .filter((e) => e.games)
              .slice(0, 3)
              .map((e, i) => arrow(e.uci, i ? "blue" : "green"))
          : [];
  function node(edge: GraphEdge, parent?: GraphEdge) {
    const link = edge.prepared[0];
    const target = {
      uci: parent?.uci ?? edge.uci,
      reply: parent ? edge.uci : undefined,
    };
    return (
      <div
        className={parent ? "branch-reply" : "branch-main"}
        key={edge.uci}
        onMouseEnter={() => point(target)}
        onMouseLeave={() => point(null)}
        onFocus={() => point(target)}
        onBlur={() => point(null)}
      >
        <button
          className={
            "branch-node" +
            (link ? " in-repertoire" : "") +
            (!edge.games ? " prepared-only" : "") +
            (!parent && square && edge.uci.startsWith(square)
              ? " piece-selected"
              : "")
          }
          data-uci={edge.uci}
          data-parent-uci={parent?.uci}
          data-level={parent ? 2 : 1}
          title={title(edge)}
          aria-label={title(edge)}
          disabled={pending}
          onClick={(e) =>
            follow(parent ?? edge, parent ? edge : undefined, e.detail === 0)
          }
        >
          <span className="branch-move">
            {parent ? edge.san : <MoveLabel san={edge.san} color={turn} />}
            {link && (
              <span className="branch-prepared-mark" title="В репертуаре">
                {icon("Checkmark", 12)}
              </span>
            )}
          </span>
          {edge.games ? (
            <>
              <span className="branch-counts">
                {edge.games}
                {!parent && <span>{percent(edge.frequency)}</span>}
              </span>
              {!parent && (
                <>
                  <ResultsBar result={edge} />
                  <b>{percent(edge.score)}</b>
                </>
              )}
            </>
          ) : (
            <span className="branch-source">
              {link ? "Подготовлено" : "Знание"}
            </span>
          )}
        </button>
        {link && onOpenRepertoire && (
          <button
            className="branch-link"
            title={`${edge.san} в репертуаре`}
            aria-label={`${edge.san} в репертуаре`}
            disabled={pending}
            onClick={() =>
              onOpenRepertoire({
                documentId: link.document_id,
                chapterId: link.chapter_id,
                nodeId: link.node_id,
              })
            }
          >
            {icon("StudyBoard", 15)}
          </button>
        )}
        {includeKnowledge && !!edge.knowledge_count && (
          <button
            className="branch-link branch-knowledge-mark"
            aria-label={`Знания после ${edge.san}: ${edge.knowledge_count}`}
            title={`Знания: ${edge.knowledge_count}`}
            disabled={pending}
            onClick={() => showKnowledge(edge)}
          >
            {icon("Book", 15)} {edge.knowledge_count}
          </button>
        )}
      </div>
    );
  }
  return (
    <section
      className="game-graph"
      aria-label="Граф партий"
      aria-busy={loading || pending}
      data-projection-line={projection?.line.join(" ")}
      ref={workspace}
      tabIndex={-1}
      onKeyDown={keys}
    >
      <div className="graph-workspace">
        <div className="graph-board">
          {props.openingSelector}
          <ChessBoard
            session={session}
            revision={session.revision + painted}
            onChange={paint}
            readOnly={pending}
            allowedMoves={ordered.map((e) => e.uci)}
            autoShapes={hints}
            onSelect={(s) => {
              point(null);
              select(s);
              if (s)
                firstLevel()
                  .find((el) => el.dataset.uci?.startsWith(s))
                  ?.scrollIntoView({ block: "nearest" });
            }}
            onMove={(a, b, p) => {
              const uci = uciInput(session, a, b, p),
                edge = ordered.find((e) => e.uci === uci);
              if (edge) follow(edge);
            }}
          />
          <div className="graph-board-actions">
            <button
              aria-label="Перевернуть доску"
              title="Перевернуть доску"
              onClick={() => {
                session.flip();
                paint();
              }}
            >
              {icon("Switch", 19)}
            </button>
            {onOpenKnowledge && (
              <button
                className="graph-create-knowledge"
                aria-label="Создать знание"
                disabled={pending || !projection}
                onClick={() =>
                  projection &&
                  onOpenKnowledge({
                    initialFen: projection.selected_fen,
                    initialLinks: knowledgeLinks(projection),
                  })
                }
              >
                {icon("Book")} В знания
              </button>
            )}
            <div>
              <button
                aria-label="К началу"
                title="К началу"
                disabled={!route.line.length}
                onClick={() => seek(0)}
              >
                {icon("JumpFirst", 19)}
              </button>
              <button
                aria-label="Назад по ветви"
                title="Назад по ветви"
                disabled={!route.line.length}
                onClick={() => seek(-1)}
              >
                {icon("JumpPrev", 20)}
              </button>
              <button
                aria-label="Вперёд по ветви"
                title="Вперёд по ветви"
                disabled={pending || !ordered.length}
                onClick={() => forward()}
              >
                {icon("JumpNext", 20)}
              </button>
            </div>
          </div>
        </div>
        <div className="graph-branches">
          <div className="branch-current">
            <span className="branch-counts">
              Партий: <b>{selected?.games ?? "…"}</b>
            </span>
            {selected && <ResultsBar result={selected} />}
            {!!selected?.games && <b>{percent(selected.score)}</b>}
            {(props.grouped || allPaths || !!projection?.alternative_paths) && (
              <label title="Включить транспозиции">
                <input
                  type="checkbox"
                  checked={allPaths}
                  onChange={(e) => setAllPaths(e.target.checked)}
                />
                Все пути
              </label>
            )}
          </div>
          <div
            className="graph-history"
            aria-label="История ветки"
            data-uci-line={route.line.join(" ")}
            ref={rail}
          >
            <button
              className="history-node"
              aria-current={!route.line.length ? "step" : undefined}
              onClick={() => seek(0)}
            >
              Начало
            </button>
            {route.line.map((uci, i) => {
              const n = projection?.path_nodes[i + 1];
              return (
                <button
                  key={i}
                  className="history-node"
                  data-ply={i + 1}
                  aria-label={`К позиции после ${n?.san ?? uci}, полуход ${i + 1}`}
                  aria-current={
                    i === route.line.length - 1 ? "step" : undefined
                  }
                  onClick={() => seek(i + 1)}
                >
                  {n?.actor === "white"
                    ? `${Math.ceil(n.absolute_ply / 2)}.`
                    : !i
                      ? "…"
                      : ""}
                  {n?.san ?? uci}
                </button>
              );
            })}
          </div>
          {error && (
            <div className="graph-error" role="alert">
              {error}
              <button onClick={refresh}>Повторить</button>
            </div>
          )}
          <div className="graph-toolbar">
            <h3>{turn === "white" ? "Ход белых" : "Ход чёрных"}</h3>
            <label>
              <input
                type="checkbox"
                checked={arrows}
                onChange={(e) => setArrows(e.target.checked)}
              />
              Стрелки
            </label>
            <label>
              <input
                type="checkbox"
                disabled={!hydrated}
                checked={includeKnowledge}
                onChange={(e) => {
                  setIncludeKnowledge(e.target.checked);
                  choose(null);
                }}
              />
              Знания
            </label>
          </div>
          <div className="graph-scroll" ref={scroll}>
            {ordered.map((edge) => {
              const preview = projection?.previews.find(
                (p) => p.uci === edge.uci,
              );
              return (
                <div className="branch-item" key={edge.uci}>
                  {node(edge)}
                  {!!preview?.replies.length && (
                    <div className="branch-replies">
                      {preview.replies.map((reply) => node(reply, edge))}
                      {!!preview.hidden && (
                        <button title="Все ответы" onClick={() => follow(edge)}>
                          +{preview.hidden}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {!ordered.length && !pending && !loading && (
              <div className="graph-empty">
                {route.line.length ? "Ветвь закончилась" : "Нет продолжений"}
              </div>
            )}
          </div>
          {includeKnowledge && !!references.length && (
            <section className="graph-knowledge" aria-label="Знания в позиции">
              <header>
                <h3>
                  {icon("Book")}{" "}
                  {choice ? `После ${choice.san}` : "Знания в позиции"} ·{" "}
                  {count}
                </h3>
                {choice && (
                  <button
                    aria-label="Закрыть список знаний"
                    onClick={() => choose(null)}
                  >
                    {icon("X", 13)}
                  </button>
                )}
              </header>
              {references.map((ref) => (
                <button
                  key={ref.document_id}
                  onClick={() => openKnowledge(ref)}
                  title={[ref.chapter_title, ...ref.tags].join(" · ")}
                >
                  {ref.title}
                  {!!ref.tags.length && <span> · {ref.tags.join(", ")}</span>}
                </button>
              ))}
              {count > references.length && onOpenKnowledge && (
                <button onClick={() => onOpenKnowledge({})}>Все знания</button>
              )}
            </section>
          )}
          {projection && !pending && (
            <GraphGames
              key={routeKey}
              scope={scope}
              projection={projection}
              open={onOpenGame}
            />
          )}
        </div>
      </div>
    </section>
  );
}
