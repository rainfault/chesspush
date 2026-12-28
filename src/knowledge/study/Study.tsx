import { useContext, useEffect, useMemo, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { errorMessage } from "../../api";
import { exportDraft } from "./api";
import type { DrawShape } from "@lichess-org/chessground/draw";
import { BoardSession } from "../../chess/BoardSession";
import { ChessBoard } from "../../chess/ChessBoard";
import { COMMON_NAGS } from "../presentation";
import { indexChapter, moveLabel } from "../navigation";
import type { KnowledgeShape } from "../types";
import { Analysis, type Preview } from "./Analysis";
import { AnalysisChart } from "./AnalysisChart";
import { advantage } from "./analysisLine";
import { engineShapes } from "./stockfish";
import {
  Active,
  Notation,
  step,
  to,
  type Cursor,
  type Position,
} from "./Board";
import {
  annotation,
  annotate,
  removeBranch,
  toggleNag,
  play,
  toggleShape,
  type Example,
} from "./material";
import { PgnHeaders } from "./Details";
import { Action, Glyph, Modal } from "./ui";

function figurine(san: string) {
  if (!/^[KQRBN]/.test(san)) return san;
  return (
    <>
      <i aria-hidden className={"fig fig-" + san[0]} />
      {san.slice(1)}
    </>
  );
}

function Thumbnail({
  ch,
  open,
  flipped,
}: {
  ch: Example;
  open: () => void;
  flipped: boolean;
}) {
  const session = useMemo(() => {
    const s = new BoardSession();
    s.loadFen(indexChapter(ch).get(ch.focus)?.node.fen ?? ch.root.fen);
    if (flipped) s.flip();
    return s;
  }, [ch, ch.focus, flipped]);
  return (
    <button className="mini" onClick={open}>
      <ChessBoard
        session={session}
        revision={session.revision}
        readOnly
        onChange={() => {}}
      />
      <span className="truncate">{ch.title}</span>
    </button>
  );
}

function Export({ pos, close }: { pos: Position; close: () => void }) {
  const [mode, pick] = useState("FEN позиции");
  const [copied, mark] = useState(false);
  const fen = mode === "FEN позиции";
  const [pgn, setPgn] = useState("");
  const [error, warn] = useState("");
  const draft = useMemo(
    () =>
      mode === "PGN главы" ? { ...pos.note, chapters: [pos.c] } : pos.note,
    [mode, pos.note, pos.c],
  );
  const value = fen ? pos.node.fen : pgn;
  useEffect(() => {
    if (fen) return;
    let stale = false;
    void exportDraft(draft)
      .then((text) => {
        if (!stale) setPgn(text);
      })
      .catch((e) => {
        if (!stale) warn(errorMessage(e));
      });
    return () => {
      stale = true;
    };
  }, [draft, fen]);
  return (
    <Modal title="FEN и PGN" close={close}>
      <div className="switch">
        {["FEN позиции", "PGN главы", "PGN всех глав"].map((v) => (
          <button
            key={v}
            aria-pressed={mode === v}
            onClick={() => {
              if (v === mode) return;
              setPgn("");
              warn("");
              pick(v);
              mark(false);
            }}
          >
            {v}
          </button>
        ))}
      </div>
      <textarea
        aria-label={fen ? "FEN" : "PGN"}
        className="mono"
        rows={fen ? 3 : 12}
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
      />
      {error && <div role="alert">{error}</div>}
      <div className="line end">
        {!fen && (
          <button
            className="soft"
            disabled={!value}
            onClick={async () => {
              try {
                const title = mode === "PGN главы" ? pos.c.title : draft.title;
                const path = await save({
                  title: "Сохранить PGN",
                  defaultPath: `${title.replace(/[<>:"/\\|?*]+/g, "_")}.pgn`,
                  filters: [{ name: "PGN", extensions: ["pgn"] }],
                });
                if (path) {
                  await exportDraft(draft, path);
                  close();
                }
              } catch (e) {
                warn(errorMessage(e));
              }
            }}
          >
            <Glyph name="Download" />
            Сохранить PGN
          </button>
        )}
        <button
          className="primary"
          disabled={!value}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              mark(true);
            } catch {
              document
                .querySelector<HTMLTextAreaElement>(
                  ".knowledge-studio dialog textarea",
                )
                ?.select();
            }
          }}
        >
          {copied ? "Скопировано" : "Копировать"}
        </button>
      </div>
    </Modal>
  );
}

export function Study({
  pos,
  set,
  update,
  go,
  settings,
  zoom,
  immersive,
  analysis,
  showAnalysis,
  pause,
  flipped,
  flip,
  preview,
  setPreview,
  marking,
  onMarking,
}: {
  pos: Position;
  set: (value: Cursor) => void;
  update: (defer?: boolean) => void;
  marking: boolean;
  onMarking: (running: boolean) => void;
  go: (ch: Example) => void;
  settings: () => void;
  zoom: () => void;
  immersive: boolean;
  analysis: boolean;
  showAnalysis: (show: boolean) => void;
  pause: () => void;
  flipped: boolean;
  flip: () => void;
  preview: Preview | null;
  setPreview: (value: Preview | null) => void;
}) {
  const { c, node, at, index, note, previous, end } = pos;
  const [record, write] = useState(true);
  const [comments, showComments] = useState(true);
  const [branches, showBranches] = useState(true);
  const [pane, show] = useState("comment");
  const [dialog, open] = useState("");
  const active = useContext(Active);
  const close = () => open("");
  const toggle = (v: string) => show(v === pane ? "" : v);
  const session = useMemo(() => {
    const s = new BoardSession();
    s.loadReplay([...at.pathIds.map((key) => index.get(key)!.node), node]);
    if (flipped) s.flip();
    return s;
  }, [node, flipped]);
  const values = preview?.node === node ? preview.values : [];
  const evaluation = annotation(node);
  const score = values[0]?.score ?? evaluation.score;
  const chance = advantage(score);
  const hints = engineShapes(session.position, values);
  const drawings = (node.shapes as DrawShape[]).filter(
    (s) =>
      !s.dest || !hints.some((h) => s.orig === h.orig && s.dest === h.dest),
  );
  const path = [...at.pathIds, node.id];
  const fork = at.pathIds.find(
    (key, i) => index.get(key)!.node.children[0]?.id !== path[i + 1],
  );
  useEffect(() => {
    if (fork) showBranches(true);
  }, [fork, node.id]);
  const single = index.size === 1;
  useEffect(() => {
    if (single && pane === "graph") show("comment");
  }, [single, pane]);
  const turn = session.position.turn;
  const result = c.headers.Result;
  const hasResult = ["1-0", "0-1", "1/2-1/2"].includes(result) && !fork;
  const caption = turn === "white" ? "Ход белых" : "Ход чёрных";
  const player = turn === "white" ? c.headers.White : c.headers.Black;
  const clock = previous?.comments.join(" ").match(/\[%clk (\d+:\d+:\d+)/)?.[1];
  const next = () => set(step(pos, 1));
  const back = () => set(step(pos, -1));
  return (
    <>
      <section
        className="diagram study"
        aria-label="Шахматный материал"
        data-chapter={c.id}
        data-node={node.id}
      >
        <ChessBoard
          key={c.id}
          session={session}
          revision={session.revision}
          onChange={() => {}}
          allowedMoves={record ? undefined : node.children.map((n) => n.uci!)}
          onMove={(orig, dest, promotion) => {
            pause();
            const count = node.children.length;
            const nextNode = play(session, node, record, orig, dest, promotion);
            if (nextNode) set(to(c, nextNode));
            if (node.children.length !== count) update();
          }}
          autoShapes={[...drawings, ...hints]}
          shapes={[]}
          onShapesChange={(shapes) => {
            const s = shapes.at(-1);
            if (!s) return;
            toggleShape(node, {
              orig: s.orig,
              dest: s.dest,
              brush: s.brush ?? "green",
            } as KnowledgeShape);
            update();
          }}
        />
        {analysis && chance !== null && !single && (
          <div className={"gauge" + (flipped ? " reversed" : "")} title={score}>
            <i style={{ height: `${50 + 50 * chance}%` }} />
          </div>
        )}
      </section>
      <section className="under" aria-label="Инструменты главы">
        <div className="player-strip">
          <span className={"side-dot " + turn} />
          <b className="truncate">
            {player && player !== "?"
              ? player
              : session.position.isCheckmate()
                ? "Мат"
                : session.position.isStalemate()
                  ? "Пат"
                  : caption}
          </b>
          <span className="ply">{moveLabel(node)}</span>
          {clock && <time>{clock}</time>}
        </div>
        <div className="study-tools">
          <Action
            name={record ? "Checkmark" : "X"}
            label="Запись ходов"
            className="rec"
            aria-pressed={record}
            onClick={() => write(!record)}
          >
            REC
          </Action>
          <Action
            name="Tag"
            label="Заголовки PGN"
            aria-pressed={pane === "headers"}
            onClick={() => toggle("headers")}
          />
          <Action
            name="BubbleSpeech"
            label="Комментарий"
            aria-pressed={pane === "comment"}
            onClick={() => {
              if (pane !== "comment")
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLTextAreaElement>(
                      ".knowledge-studio .comment-box",
                    )
                    ?.focus(),
                );
              toggle("comment");
            }}
          />
          <Action
            label="Знаки хода"
            aria-pressed={pane === "glyphs"}
            onClick={() => toggle("glyphs")}
          >
            !?
          </Action>
          <Action
            name="BarChart"
            label={
              !analysis
                ? "Показать анализ"
                : pane === "graph"
                  ? "Закрыть график"
                  : "Анализ"
            }
            aria-pressed={pane === "graph"}
            disabled={single && analysis}
            onClick={() => {
              if (!analysis) showAnalysis(true);
              if (!single) toggle("graph");
            }}
          />
          <Action
            name="Multiboard"
            label="Обзор глав"
            onClick={() => open("all")}
          />
          <Action
            name="ShareAndroid"
            label="FEN и PGN"
            onClick={() => open("export")}
          />
          <Action
            name="InfoCircle"
            label="О позиции"
            aria-pressed={pane === "info"}
            onClick={() => toggle("info")}
          />
        </div>
        {pane === "comment" && (
          <textarea
            className="comment-box"
            key={node.id}
            aria-label="Комментарий к позиции"
            spellCheck={false}
            value={evaluation.text}
            onFocus={pause}
            onChange={(e) => {
              annotate(node, e.target.value);
              update(true);
            }}
          />
        )}
        {pane === "glyphs" && (
          <div className="paper glyphs">
            {COMMON_NAGS.map(([num, symbol, label]) => (
              <Action
                key={num}
                label={label}
                disabled={!node.san}
                aria-pressed={node.nags.includes(num)}
                onClick={() => {
                  toggleNag(node, num);
                  update();
                }}
              >
                {symbol}
              </Action>
            ))}
            <Action
              name="Trash"
              label="Убрать стрелки и кружки"
              disabled={!node.shapes.length}
              onClick={() => {
                node.shapes = [];
                update();
              }}
            />
          </div>
        )}
        {pane === "headers" && (
          <div className="paper chapter-data scroll">
            <div className="line">
              <strong className="grow truncate">{c.title}</strong>
              <Action name="Gear" label="Настройки главы" onClick={settings} />
            </div>
            <PgnHeaders
              headers={c.headers}
              change={(headers) => {
                c.headers = headers;
                update(true);
              }}
            />
          </div>
        )}
        {pane === "info" && (
          <div className="paper position-data scroll">
            <div className="line">
              <strong className="grow truncate">{c.title}</strong>
              <span>{moveLabel(node)}</span>
            </div>
            <label className="line">
              FEN
              <input
                readOnly
                value={node.fen}
                onFocus={(e) => e.target.select()}
              />
            </label>
          </div>
        )}
        {analysis && pane === "graph" && !single && (
          <AnalysisChart
            key={c.id}
            pos={pos}
            seek={(n) => set({ ...to(c, n), lineEnd: end.id })}
            exportGame={() => open("export")}
            empty={
              <div className="paper no-eval">
                {marking ? "Разметка…" : "Нет оценок для графика"}
              </div>
            }
          />
        )}
      </section>
      <section className="sheet paper column" aria-label="Ходы">
        {analysis && active && (
          <Analysis
            key={"engine-" + c.id}
            pos={pos}
            preview={preview}
            onPreview={setPreview}
            onAnnotation={update}
            onMarking={onMarking}
          />
        )}
        <Notation
          key={c.id}
          pos={pos}
          set={set}
          branches={branches}
          comments={comments}
          renderSan={figurine}
          scores={analysis}
        />
        {hasResult && (
          <div className="final-score">
            <strong>{result.replace("1/2-1/2", "½–½")}</strong>
            <em>
              {result === "1-0"
                ? "Победа белых"
                : result === "0-1"
                  ? "Победа чёрных"
                  : "Ничья"}
            </em>
          </div>
        )}
      </section>
      <div className="move-nav">
        <Action name="ChasingArrows" label="Перевернуть доску" onClick={flip} />
        <Action
          name="Bullseye"
          label="К исходному примеру"
          onClick={() => set(to(c))}
        />
        <Action
          name="JumpFirst"
          label="Начало главы"
          disabled={!previous}
          onClick={() => set(to(c, c.root))}
        />
        <Action
          name="JumpPrev"
          label="Предыдущий ход"
          disabled={!previous}
          onClick={back}
        />
        <Action
          name="JumpNext"
          label="Следующий ход"
          disabled={node === end}
          onClick={next}
        />
        <Action
          name="JumpLast"
          label="Конец варианта"
          disabled={node === end}
          onClick={() => set(to(c, end))}
        />
        <Action
          name="Hamburger"
          label="Меню ходов"
          onClick={() => open("moves")}
        />
      </div>
      {dialog === "all" && (
        <Modal title="Обзор глав" close={close}>
          <div className="thumbnails">
            {note.chapters.map((ch) => (
              <Thumbnail
                ch={ch}
                key={ch.id}
                flipped={flipped}
                open={() => {
                  go(ch);
                  close();
                }}
              />
            ))}
          </div>
        </Modal>
      )}
      {dialog === "export" && <Export pos={pos} close={close} />}
      {dialog === "moves" && (
        <Modal title="Ходы" close={close}>
          <div className="menu-options">
            <button
              onClick={() => {
                showAnalysis(!analysis);
                setPreview(null);
                if (pane === "graph") show("comment");
                close();
              }}
            >
              <Glyph name="BarChart" />
              {analysis ? "Скрыть анализ" : "Показать анализ"}
            </button>
            <button
              onClick={() => {
                showComments(!comments);
                close();
              }}
            >
              <Glyph name="BubbleSpeech" />
              {comments ? "Скрыть комментарии" : "Показать комментарии"}
            </button>
            <button
              onClick={() => {
                if (branches && fork) set(to(c, index.get(fork)!.node));
                showBranches(!branches);
                close();
              }}
            >
              <Glyph name="List" />
              {branches ? "Свернуть варианты" : "Показать варианты"}
            </button>
            <button
              onClick={() => {
                c.focus = node.id;
                close();
                update();
              }}
              disabled={node.id === c.focus}
            >
              <Glyph name="Bullseye" />
              Открывать главу с этой позиции
            </button>
            <button
              disabled={!previous || previous.children[0] === node || marking}
              onClick={() => {
                previous!.children = [
                  node,
                  ...previous!.children.filter((n) => n !== node),
                ];
                update();
                close();
              }}
            >
              <Glyph name="UpTriangle" />
              Сделать главным вариантом
            </button>
            <button
              className="red"
              disabled={!previous || marking}
              onClick={() => open("remove")}
            >
              <Glyph name="Trash" />
              Удалить ветвь
            </button>
            <button
              onClick={() => {
                zoom();
                close();
              }}
            >
              <Glyph name="Expand" />
              {immersive ? "Показать навигацию" : "Скрыть навигацию"}
            </button>
          </div>
        </Modal>
      )}
      {dialog === "remove" && previous && (
        <Modal title="Удалить ход с продолжениями?" close={close}>
          <p>{moveLabel(node)}</p>
          <div className="line end">
            <button onClick={close}>Отмена</button>
            <button
              className="red"
              onClick={() => {
                removeBranch(c, node);
                set(to(c, previous));
                update();
                close();
              }}
            >
              Удалить
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
