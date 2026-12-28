import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DrawShape } from "@lichess-org/chessground/draw";
import { ChessBoard } from "../chess/ChessBoard";
import type { KnowledgeDocument, KnowledgeShape } from "../knowledge/types";
import type { Grade, OpenReview } from "./api";
import {
  disc,
  Glyph,
  icon,
  KnowledgeDialog,
  Ruler,
  TagDialog,
  Tags,
} from "./Controls";
import {
  boardAt,
  fieldText,
  fig,
  formatSan,
  glyphs,
  initialPly,
  letter,
  moveFromBoard,
  notationPairs,
  parseLine,
  result,
  type Model,
  type Row,
} from "./model";
import { useComparison, useReview } from "./useReview";
import { Card, Comparison, EngineStatus, type View } from "./Results";

function Notation({
  model,
  row,
  locked,
  seek,
}: {
  model: Model;
  row: Row;
  locked: boolean;
  seek: (p: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = locked ? row.p : model.total;
  useLayoutEffect(() => {
    const parent = ref.current!;
    function scroll() {
      if (locked) {
        parent.scrollTop = parent.scrollHeight;
        return;
      }
      const current = parent.querySelector("[aria-current]");
      if (current) {
        const box = current.getBoundingClientRect();
        if (box.height)
          parent.scrollTop +=
            box.top -
            parent.getBoundingClientRect().top -
            box.height * Math.floor((parent.clientHeight * 0.43) / box.height);
      } else parent.scrollTop = 0;
    }
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [row.p, locked]);
  return (
    <>
      <div ref={ref} className={"notation" + (locked ? " cutoff" : "")}>
        {notationPairs(model.played, last).map((pair) => (
          <div className="pair" key={pair.number}>
            <span>{pair.number}</span>
            {[pair.white, pair.black].map((n, i) => {
              if (!n)
                return !i ? (
                  <span key={i} />
                ) : locked ? null : (
                  <strong key={i}>{result(model.game.result)}</strong>
                );
              const r = model.rows[n];
              return (
                <button
                  key={i}
                  data-ply={n}
                  title={
                    r.mark +
                    " · " +
                    (r.grade ? fieldText[r.grade] : "Без оценки")
                  }
                  aria-current={n === row.p ? "step" : undefined}
                  disabled={locked}
                  onClick={() => seek(n)}
                >
                  <span>
                    {r.move.san}
                    {r.grade !== "ok" && <Glyph g={r.grade} />}
                  </span>
                  <span className="tiny">
                    {r.critical && icon("Star", 14)}
                    {!r.grade && <em title="Без оценки" />}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
        {!locked && last > 0 && model.played[last].absolute_ply % 2 === 0 && (
          <div className="outcome">{result(model.game.result)}</div>
        )}
      </div>
      {locked && (
        <div className="concealed" role="status">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 3l18 18M9.8 5.2A11 11 0 0 1 12 5c5 0 8.5 4 10 7a18 18 0 0 1-3.1 4.2M15.5 18.4A10 10 0 0 1 12 19C7 19 3.5 15 2 12a17 17 0 0 1 4.2-5.1M10 10a3 3 0 0 0 4 4" />
          </svg>
          Продолжение и варианты скрыты
        </div>
      )}
    </>
  );
}
function Navigation({
  p,
  max,
  seek,
}: {
  p: number;
  max: number;
  seek: (n: number) => void;
}) {
  return (
    <div className="navbtns">
      {(["JumpFirst", "JumpPrev", "JumpNext", "JumpLast"] as const).map(
        (k, i) => (
          <button
            key={k}
            title={["В начало", "Назад", "Вперёд", "В конец"][i]}
            disabled={i < 2 ? !p : p === max}
            onClick={() => seek([0, p - 1, p + 1, max][i])}
          >
            {icon(k, i === 1 || i === 2 ? 23 : 19)}
          </button>
        ),
      )}
    </div>
  );
}
interface Draft {
  index: number;
  text: string;
  guess: number | null;
  cursor: number;
  invalid?: boolean;
}
interface Props {
  active: boolean;
  review: OpenReview;
  requested?: number;
  card: boolean;
  close: (completed: boolean) => void;
  settings: () => void;
  knowledge: (id: string) => void;
  tree: (
    doc: KnowledgeDocument,
    p: number,
    nodeId: string,
    unlocked: boolean,
  ) => void;
}
export function Studio({
  active,
  review,
  requested,
  card,
  close,
  settings,
  knowledge,
  tree,
}: Props) {
  const {
    model,
    done,
    busy,
    edit,
    complete,
    text,
    run,
    flush,
    problem,
    error,
    extract,
    links,
  } = useReview(review);
  const { total, missing, game } = model;
  const [p, select] = useState(() => initialPly(model, requested)),
    [flip, rotate] = useState(game.own_color === "black");
  const [view, setView] = useState<View>(card ? "card" : "chart"),
    [index, pick] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null),
    [path, preview] = useState<string[]>([]);
  const [notes, annotate] = useState(false),
    [thermo, expand] = useState(false),
    [highlight, light] = useState(-1);
  const [popup, show] = useState<"pos" | "game" | "knowledge" | null>(null);
  const [drawings, draw] = useState<DrawShape[]>([]);
  const row = model.rows[p],
    id = row.node.id,
    absolute = row.move.absolute_ply;
  const parsed = useMemo(
    () => parseLine(row, draft?.text ?? ""),
    [row, draft?.text],
  );
  const extra = draft ? parsed.uci.slice(0, draft.cursor) : path;
  const session = useMemo(
    () => boardAt(model.played, p, extra, flip),
    [model.played, p, extra.join(" "), flip],
  );
  const comparison = useComparison(done, model.document);
  const next = missing.find((n) => n > p) ?? missing.find((n) => n !== p);
  const first = missing.find((n) => n > p) ?? missing[0];
  const saved = links[id] ?? [];
  const go = (v: View) => {
    setView(v);
    preview([]);
    window.scrollTo(0, 0);
  };
  const seek = (n: number) => {
    if (n < 0 || n > total || draft) return;
    void flush();
    select(n);
    light(-1);
    expand(false);
    preview([]);
    pick(0);
  };
  const inspect = (i: number) => {
    go("lines");
    pick(i);
    preview(row.lines[i].nodes.map((n) => n.uci!));
  };
  const start = (i: number, move?: string) => {
    void flush();
    error("");
    annotate(false);
    light(-1);
    const line = row.lines[i];
    setDraft({
      index: i,
      text: line?.text ?? (move ? formatSan([move], absolute) : ""),
      guess: line?.guess ?? null,
      cursor: line?.nodes.length ?? (move ? 1 : 0),
    });
  };
  const cancel = () => {
    setDraft(null);
    error("");
    preview([]);
  };
  const moveCursor = (n: number) => {
    if (draft)
      setDraft({
        ...draft,
        cursor: Math.min(parsed.uci.length, Math.max(0, n)),
      });
  };
  const updateLine = (moves: string[]) => {
    if (draft)
      setDraft({
        index: draft.index,
        text: formatSan(moves, absolute),
        guess: null,
        cursor: moves.length,
      });
  };
  const write = () => {
    if (!draft || draft.guess == null || !parsed.uci.length) return;
    const i = draft.index;
    void edit(
      id,
      {
        type: "line",
        previous: row.lines[i]?.id,
        moves: parsed.uci,
        guess: draft.guess,
      },
      () => {
        light(i < 0 ? row.lines.length : i);
        cancel();
      },
    );
  };
  const toggle = () =>
    void edit(id, { type: "critical", value: !row.critical }, () =>
      expand(!row.critical),
    );
  const grade = (value: Grade) =>
    void edit(id, { type: "grade", value: row.grade === value ? null : value });
  const openTree = () => void run((doc) => tree(doc, p, id, done));
  const exit = () => void run(() => close(done));
  const back = () => {
    if (!busy) {
      show(null);
      error("");
    }
  };
  const finish = () =>
    void complete(true, () => {
      if (!row.critical && model.critical.length) seek(model.critical[0].p);
      go("chart");
    });
  const changeView = (v: View) => {
    go(v);
    if (v === "lines" && (!row.critical || !row.lines.length))
      seek(model.critical.find((r) => r.lines.length)?.p ?? p);
  };
  const play = (move: string) => {
    if (draft) updateLine([...parsed.san.slice(0, draft.cursor), move]);
    else if (model.played[p + 1]?.san === move) seek(p + 1);
    else start(-1, move);
  };
  useLayoutEffect(() => draw([]), [p, !!draft, extra.join(" ")]);
  useEffect(() => {
    if (!active) void flush();
  }, [active]);
  useEffect(() => {
    if (!active || popup || view === "card") return;
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(
          'dialog[open], [role="dialog"][aria-modal="true"], .promotion',
        )
      )
        return;
      if (e.key === "Escape") {
        if (draft && !busy) cancel();
        else if (notes) {
          void flush();
          annotate(false);
        } else if (view === "expanded") go("chart");
        else preview([]);
        return;
      }
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.matches("input, textarea, select"))
      )
        return;
      if (/^[1-7]$/.test(e.key)) {
        if (
          done ||
          !p ||
          notes ||
          draft ||
          busy ||
          e.repeat ||
          e.ctrlKey ||
          e.altKey ||
          e.metaKey ||
          e.shiftKey
        )
          return;
        e.preventDefault();
        grade(glyphs[Number(e.key) - 1]);
        return;
      }
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const n =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? draft
              ? parsed.san.length
              : total
            : (draft?.cursor ?? p) + (e.key === "ArrowLeft" ? -1 : 1);
      if (draft) moveCursor(n);
      else seek(n);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const branches = (
    <div className="branches">
      <div className="line">
        <h4>Варианты {row.lines.length || ""}</h4>
        {!done && (
          <button className="link addbranch" onClick={() => start(-1)}>
            ＋ Добавить
          </button>
        )}
      </div>
      {row.lines.map((line, i) => (
        <button
          key={line.id}
          className={"lineitem" + (highlight === i ? " added" : "")}
          onClick={() => (done ? inspect(i) : start(i))}
        >
          <span>{letter(i)}</span>
          <b>{line.text}</b>
          <strong>{fig(line.guess)}</strong>
          {!done && icon("Pencil", 13)}
        </button>
      ))}
    </div>
  );
  const tag = (
    <Tags values={row.tags} scope="позиции" edit={() => show("pos")} />
  );
  const book = (
    <button
      className={done ? "link tobook" : "secondary"}
      onClick={() => void run(() => show("knowledge"))}
    >
      {icon("Book", 17)}
      {saved.length ? "В знаниях" : "В знания"}
    </button>
  );
  const editor = (
    <button className="link" onClick={openTree}>
      {icon("StudyBoard", 17)} Дерево вариантов
    </button>
  );
  const player = (black: boolean) => (
    <span className="who">
      {disc(black)}
      <strong>{game[black ? "black" : "white"].name}</strong>
    </span>
  );
  const treeStatus = <EngineStatus state={comparison} settings={settings} />;
  return (
    <>
      {problem && !popup && (
        <div role="alert" className="review-error red">
          {problem}
          <button onClick={() => error("")}>{icon("X")}</button>
        </div>
      )}
      {done && view === "card" ? (
        <Card
          {...{ model, row, seek, inspect, links, exit }}
          scores={comparison.scores}
          tag={() => show("game")}
          change={changeView}
          status={treeStatus}
          write={(value) => text(id, { type: "conclusion", text: value })}
          flush={flush}
        />
      ) : (
        <main
          className={
            "review " +
            (done ? "after" : "before") +
            (view === "expanded" ? " enlarged" : "")
          }
        >
          {view !== "expanded" && (
            <div className="reviewdesk">
              <section className="workspace">
                <div className="ground">
                  <ChessBoard
                    session={session}
                    revision={
                      flip
                        ? -1 - absolute - extra.length
                        : absolute + extra.length
                    }
                    onChange={() => {}}
                    readOnly={done || (!draft && p === total)}
                    shapes={
                      draft || path.length
                        ? drawings
                        : (row.node.shapes as DrawShape[])
                    }
                    onShapesChange={(shapes) => {
                      if (draft || path.length) {
                        draw(shapes);
                        return;
                      }
                      const values = shapes
                        .filter(
                          (s) =>
                            s.brush &&
                            ["green", "red", "blue", "yellow"].includes(
                              s.brush,
                            ),
                        )
                        .map((s) => ({
                          brush: s.brush as KnowledgeShape["brush"],
                          orig: s.orig,
                          dest: s.dest,
                        }));
                      void edit(id, { type: "shapes", shapes: values });
                    }}
                    onMove={(a, b, promotion) => {
                      const move = moveFromBoard(session, a, b, promotion);
                      if (move) play(move);
                    }}
                  />
                </div>
                <div className="underboard">
                  <button
                    className="square"
                    title="Перевернуть доску"
                    onClick={() => rotate(!flip)}
                  >
                    {icon("Switch", 18)}
                  </button>
                  {draft || path.length ? (
                    <button
                      className="link"
                      disabled={busy}
                      onClick={() => (draft ? cancel() : preview([]))}
                    >
                      {icon("Back")} К {row.mark}
                    </button>
                  ) : (
                    <div className="names">
                      {player(false)}
                      <span>–</span>
                      {player(true)}
                    </div>
                  )}
                  {draft ? (
                    <Navigation
                      p={draft.cursor}
                      max={parsed.uci.length}
                      seek={moveCursor}
                    />
                  ) : (
                    <Navigation p={p} max={total} seek={seek} />
                  )}
                </div>
              </section>
              <section className="paper movebox">
                {draft ? (
                  <div className="strip calculating">
                    <h3>Ходы партии</h3>
                    <span>До {row.mark}</span>
                  </div>
                ) : (
                  <div className="strip">
                    <button
                      className="square"
                      title="К партиям"
                      disabled={busy}
                      onClick={exit}
                    >
                      {icon("LessThan", 15)}
                    </button>
                    <h3>Ходы</h3>
                    {done ? (
                      <b className="green">
                        {icon("Checkmark", 14)} {total} / {total}
                      </b>
                    ) : (
                      <>
                        <button
                          className="progress-link"
                          disabled={!missing.length}
                          title={
                            missing.length
                              ? "К ходу без оценки"
                              : "Все ходы оценены"
                          }
                          onClick={() => seek(first)}
                        >
                          {total - missing.length} / {total}
                          {!!missing.length && icon("JumpNext", 14)}
                        </button>
                        <button
                          className={"square" + (notes ? " here" : "")}
                          title="Заметки и теги"
                          aria-label="Заметки и теги"
                          onClick={() => {
                            void flush();
                            annotate(!notes);
                          }}
                        >
                          {icon("BubbleSpeech", 19)}
                        </button>
                        <div className="thinprogress">
                          <b
                            style={{
                              width: `${100 * (1 - missing.length / (total || 1))}%`,
                            }}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
                <Notation
                  model={model}
                  row={row}
                  locked={!!draft}
                  seek={seek}
                />
                {!done &&
                  (draft ? (
                    <div className="draft">
                      <div className="toolhead">
                        <strong>
                          {icon("Star", 17)} {row.mark}
                        </strong>
                        <span>
                          Вариант{" "}
                          {letter(
                            draft.index < 0 ? row.lines.length : draft.index,
                          )}
                        </span>
                        <button
                          disabled={busy}
                          aria-label="Закрыть ветвь"
                          className="square"
                          onClick={cancel}
                        >
                          {icon("X", 14)}
                        </button>
                      </div>
                      <div className="linepieces">
                        <button
                          title="К исходной позиции"
                          onClick={() => moveCursor(0)}
                          className={!draft.cursor ? "here" : ""}
                        >
                          {icon("JumpFirst", 15)}
                        </button>
                        {parsed.san.map((m, i) => (
                          <button
                            key={i}
                            className={draft.cursor === i + 1 ? "here" : ""}
                            onClick={() => moveCursor(i + 1)}
                          >
                            {formatSan([m], absolute + i)}
                          </button>
                        ))}
                        <button
                          disabled={!parsed.san.length}
                          title="Отменить ход"
                          onClick={() => updateLine(parsed.san.slice(0, -1))}
                        >
                          {icon("Back", 15)}
                        </button>
                      </div>
                      <input
                        type="text"
                        aria-label="Мой вариант"
                        autoComplete="off"
                        value={draft.text}
                        placeholder={
                          absolute % 2 ? "Ход чёрных…" : "Ход белых…"
                        }
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            text: e.target.value,
                            guess: null,
                            cursor: 0,
                            invalid: false,
                          })
                        }
                        onBlur={() =>
                          setDraft({
                            ...draft,
                            cursor: parsed.uci.length,
                            invalid: !!parsed.problem,
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                        }}
                      />
                      {draft.invalid && (
                        <div className="red" role="alert">
                          {parsed.problem}
                        </div>
                      )}
                      <Ruler
                        value={draft.guess}
                        set={(guess) => setDraft({ ...draft, guess })}
                      />
                      <div className="line">
                        {draft.index >= 0 && (
                          <button
                            className="square red"
                            disabled={busy}
                            title="Удалить ветвь"
                            onClick={() =>
                              void edit(
                                id,
                                {
                                  type: "remove",
                                  end_id: row.lines[draft.index].id,
                                },
                                cancel,
                              )
                            }
                          >
                            {icon("Trash", 17)}
                          </button>
                        )}
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={cancel}
                        >
                          Отмена
                        </button>
                        <button
                          className="action"
                          disabled={
                            busy || !parsed.uci.length || draft.guess == null
                          }
                          onClick={write}
                        >
                          {icon("Checkmark", 15)} Сохранить ветвь
                        </button>
                      </div>
                    </div>
                  ) : notes ? (
                    <div className="notes">
                      <div className="line">
                        <h3>Заметки · {row.mark}</h3>
                        <button
                          title="Свернуть заметки"
                          className="square"
                          onClick={() => annotate(false)}
                        >
                          {icon("X", 13)}
                        </button>
                      </div>
                      <textarea
                        key={id}
                        rows={3}
                        aria-label="Комментарий к ходу"
                        placeholder="Комментарий к ходу"
                        defaultValue={row.comment}
                        onChange={(e) =>
                          text(id, { type: "comment", text: e.target.value })
                        }
                        onBlur={() => void flush()}
                      />
                      <div>
                        <h4>Позиция</h4>
                        {tag}
                      </div>
                      <div>
                        <h4>Партия</h4>
                        <Tags
                          values={model.tags}
                          scope="партии"
                          edit={() => show("game")}
                        />
                      </div>
                      <div className="line">
                        {book}
                        {editor}
                      </div>
                    </div>
                  ) : (
                    <div className="grading">
                      <div className="toolhead">
                        <strong>{row.mark}</strong>
                        {p < total && (
                          <button
                            className={"star" + (row.critical ? " on" : "")}
                            disabled={busy}
                            aria-label="Критическая позиция"
                            aria-pressed={row.critical}
                            onClick={toggle}
                          >
                            {icon(row.critical ? "Star" : "StarOutline", 18)}
                            Критическая позиция
                          </button>
                        )}
                      </div>
                      {!!p && (
                        <div className="glyphs">
                          {glyphs.map((g, i) => (
                            <button
                              key={g}
                              disabled={busy}
                              aria-label={fieldText[g]}
                              aria-keyshortcuts={String(i + 1)}
                              title={`${fieldText[g]} (${i + 1})`}
                              aria-pressed={row.grade === g}
                              onClick={() => grade(g)}
                            >
                              <Glyph g={g} />
                            </button>
                          ))}
                        </div>
                      )}
                      {!!p && (
                        <div className="grade-label">
                          <span>
                            {row.grade ? fieldText[row.grade] : "Без оценки"}
                          </span>
                          <button
                            aria-label="Оценка позиции"
                            aria-expanded={thermo}
                            onClick={() => expand(!thermo)}
                          >
                            {icon("LineGraph", 16)}{" "}
                            {thermo
                              ? "Свернуть"
                              : row.point != null
                                ? "Моя оценка " + fig(row.point)
                                : "Оценка позиции"}{" "}
                            {icon(thermo ? "UpTriangle" : "DownTriangle", 10)}
                          </button>
                        </div>
                      )}
                      {thermo && !!p && (
                        <Ruler
                          key={id}
                          label={"Позиция после " + row.mark}
                          value={row.point}
                          set={(cp) => void edit(id, { type: "point", cp })}
                        />
                      )}
                      {row.critical && p < total && branches}
                      {!row.critical && !!row.lines.length && (
                        <button className="link full" onClick={toggle}>
                          Вернуть варианты · {row.lines.length}
                        </button>
                      )}
                      {!missing.length ? (
                        <button
                          className="action full finish"
                          disabled={busy || !total}
                          onClick={finish}
                        >
                          {icon("Checkmark", 16)} Завершить разбор
                        </button>
                      ) : (
                        <button
                          className={
                            "full advance " +
                            (row.grade ? "action" : "secondary")
                          }
                          disabled={busy}
                          onClick={() => {
                            if (p && !row.grade)
                              void edit(
                                id,
                                { type: "grade", value: "ok" },
                                () => {
                                  if (next) seek(next);
                                },
                              );
                            else if (next) seek(next);
                          }}
                        >
                          {!p
                            ? "К первому ходу"
                            : row.grade
                              ? "Следующий без оценки"
                              : "Без замечаний"}
                          {icon(
                            !row.grade && p && !next ? "Checkmark" : "JumpNext",
                            17,
                          )}
                        </button>
                      )}
                    </div>
                  ))}
              </section>
              {done && (
                <aside className="paper record">
                  <div className="line">
                    <h3>
                      {row.mark} <Glyph g={row.grade} />
                    </h3>
                    <button className="link" onClick={() => go("card")}>
                      Карточка партии {icon("GreaterThan", 12)}
                    </button>
                  </div>
                  <div className="pins">
                    {model.critical.map((r) => (
                      <button
                        key={r.p}
                        className={p === r.p ? "here" : ""}
                        onClick={() => seek(r.p)}
                      >
                        {icon("Star", 12)} {r.mark}
                      </button>
                    ))}
                  </div>
                  {row.comment && <p>{row.comment}</p>}
                  {tag}
                  {row.critical && !!row.lines.length && branches}
                  <div className="line">
                    {book}
                    {editor}
                  </div>
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => void complete(false, () => go("chart"))}
                  >
                    {icon("Pencil", 14)} Продолжить разбор
                  </button>
                </aside>
              )}
            </div>
          )}
          {done && (
            <>
              {treeStatus}
              <Comparison
                {...{ model, row, view, seek, index, inspect, path }}
                change={changeView}
                preview={(moves) => {
                  if (view === "expanded") go("chart");
                  preview(moves);
                }}
                state={comparison}
              />
            </>
          )}
        </main>
      )}
      {popup === "knowledge" ? (
        <KnowledgeDialog
          model={model}
          row={row}
          initial={index}
          links={saved}
          open={(v) => {
            back();
            knowledge(v);
          }}
          close={back}
          busy={busy}
          problem={problem}
          commit={(m) => void extract(id, m, () => show(null))}
        />
      ) : (
        popup && (
          <TagDialog
            model={model}
            row={row}
            game={popup === "game"}
            close={back}
            busy={busy}
            problem={problem}
            commit={(tags) =>
              void edit(
                id,
                { type: "tags", game: popup === "game", tags },
                () => show(null),
              )
            }
          />
        )
      )}
    </>
  );
}
