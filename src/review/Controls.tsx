import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { licon, type LiconKey } from "../../public/lichess/licon";
import { BoardSession } from "../chess/BoardSession";
import { ChessBoard } from "../chess/ChessBoard";
import { tagSuggestions } from "../knowledge/api";
import { fieldText, fig, glyphs, result, type Row, type Model } from "./model";
import type { Grade } from "./api";

export const icon = (key: LiconKey, size?: number) => (
  <i aria-hidden="true" style={{ fontSize: size }}>
    {licon[key]}
  </i>
);
export const disc = (black = false) => (
  <span className={"disc" + (black ? " black" : "")} />
);
export function Glyph({ g }: { g?: Grade | null }) {
  return g ? (
    <b className={"g g" + glyphs.indexOf(g)} title={fieldText[g]}>
      {g === "ok" ? icon("Checkmark", 14) : g}
    </b>
  ) : null;
}
export function Mini({
  fen,
  pgn,
  flip = false,
}: {
  fen?: string;
  pgn?: string;
  flip?: boolean;
}) {
  const session = useMemo(() => {
    const s = new BoardSession();
    if (fen) s.loadFen(fen);
    else if (pgn) s.loadPgn(pgn);
    if (flip) s.flip();
    return s;
  }, [fen, pgn, flip]);
  return (
    <div className="mini">
      <ChessBoard
        key={fen ?? pgn}
        session={session}
        readOnly
        revision={session.revision}
        onChange={() => {}}
      />
    </div>
  );
}
export function Tags({
  values,
  edit,
  scope,
}: {
  values: string[];
  edit?: () => void;
  scope?: string;
}) {
  return (
    <div className="tags">
      {values.map((t) => (
        <span className="tag" key={t}>
          {t}
        </span>
      ))}
      {edit && (
        <button className="add" aria-label={"Теги " + scope} onClick={edit}>
          + Тег
        </button>
      )}
    </div>
  );
}
function Dialog({
  title,
  close,
  children,
  size,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  size: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={"modal " + size}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          const box = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < box.left ||
            e.clientX > box.right ||
            e.clientY < box.top ||
            e.clientY > box.bottom
          )
            close();
        }
      }}
    >
      <div className="line">
        <h2>{title}</h2>
        <button className="square" aria-label="Закрыть" onClick={close}>
          {icon("X")}
        </button>
      </div>
      {children}
    </dialog>
  );
}
interface Common {
  close: () => void;
  busy: boolean;
  problem: string;
  model: Model;
  row: Row;
}
export function TagDialog({
  model,
  row,
  game,
  close,
  busy,
  problem,
  commit,
}: Common & { game: boolean; commit: (tags: string[]) => void }) {
  const [values, set] = useState(game ? model.tags : row.tags),
    [q, query] = useState(""),
    [history, suggest] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void tagSuggestions(q)
      .then((v) => {
        if (alive) suggest(v);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [q]);
  const norm = (s: string) => s.trim().toLowerCase();
  const available = [
    ...new Set([
      ...history,
      ...model.tags,
      ...model.rows.flatMap((r) => r.tags),
    ]),
  ].filter((t) => !values.includes(t) && norm(t).includes(norm(q)));
  const fresh =
    !!q.trim() && ![...available, ...values].some((t) => norm(t) === norm(q));
  const add = (t: string) => {
    set([...values, t]);
    query("");
  };
  return (
    <Dialog
      title={game ? "Теги партии" : "Теги позиции · " + row.mark}
      close={close}
      size="tagdialog"
    >
      <div className="tags">
        {values.map((t) => (
          <button
            className="tag"
            key={t}
            onClick={() => set(values.filter((v) => v !== t))}
          >
            {t}
            {icon("X", 10)}
          </button>
        ))}
      </div>
      <input
        autoFocus
        maxLength={64}
        aria-label="Новый тег"
        placeholder="Найти или создать тег"
        value={q}
        onChange={(e) => query(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (fresh) add(q.trim());
            else if (available[0]) add(available[0]);
          }
        }}
      />
      {fresh && (
        <button className="link newtag" onClick={() => add(q.trim())}>
          ＋ Создать <span className="tag">{q.trim()}</span>
        </button>
      )}
      <div className="tags options">
        {available.map((t) => (
          <button className="tag" key={t} onClick={() => add(t)}>
            {t}
          </button>
        ))}
      </div>
      {problem && (
        <p className="red" role="alert">
          {problem}
        </p>
      )}
      <footer>
        <button onClick={close}>Отмена</button>
        <button
          className="action"
          disabled={busy}
          onClick={() => commit(fresh ? [...values, q.trim()] : values)}
        >
          Готово
        </button>
      </footer>
    </Dialog>
  );
}
export type Material = {
  title: string;
  comment: string;
  scope: "position" | "branch" | "game";
  endId?: string;
};
export function KnowledgeDialog({
  model,
  row,
  close,
  busy,
  problem,
  commit,
  initial,
  links,
  open,
}: Common & {
  initial: number;
  links: string[];
  open: (id: string) => void;
  commit: (data: Material) => void;
}) {
  const { game } = model;
  const [scope, choose] = useState<Material["scope"]>("position"),
    [title, set] = useState(
      `${row.mark} · ${game.replay.opening?.name ?? model.document.title}`,
    );
  const [comment, write] = useState(row.comment),
    [index, pick] = useState(row.lines[initial] ? initial : 0);
  return (
    <Dialog title="Сохранить в знания" close={close} size="knowledge">
      <div className="tabbar">
        {(["position", "branch", "game"] as const).map((k, i) => (
          <button
            key={k}
            disabled={k === "branch" && !row.lines.length}
            aria-pressed={scope === k}
            onClick={() => choose(k)}
          >
            {["Позиция", "Вариант", "Вся партия"][i]}
          </button>
        ))}
      </div>
      <div className="kbgrid">
        <div>
          <Mini fen={row.move.fen} flip={game.own_color === "black"} />
          <div className="smallrow">
            {row.mark} · Ход {row.move.absolute_ply % 2 ? "чёрных" : "белых"}
          </div>
        </div>
        <div className="kbf">
          <label>
            Название
            <input
              maxLength={200}
              value={title}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <label>
            Комментарий
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <Tags
            values={
              scope === "game" || !row.tags.length ? model.tags : row.tags
            }
          />
        </div>
      </div>
      <div className="kbsource">
        {icon("Link")} {game.white.name} — {game.black.name} ·{" "}
        {scope === "position" ? (
          row.mark
        ) : scope === "game" ? (
          result(game.result)
        ) : (
          <select
            value={index}
            aria-label="Сохранить вариант"
            onChange={(e) => pick(+e.target.value)}
          >
            {row.lines.map((l, i) => (
              <option key={l.id} value={i}>
                {l.text} · {fig(l.guess)}
              </option>
            ))}
          </select>
        )}
      </div>
      {problem && (
        <p className="red" role="alert">
          {problem}
        </p>
      )}
      <footer>
        {links.map((id, i) => (
          <button key={id} className="link" onClick={() => open(id)}>
            Открыть знание {links.length > 1 ? i + 1 : ""}
          </button>
        ))}
        <button onClick={close}>Отмена</button>
        <button
          className="action"
          disabled={busy || !title.trim()}
          onClick={() =>
            commit({
              title,
              comment,
              scope,
              endId: scope === "branch" ? row.lines[index].id : undefined,
            })
          }
        >
          {icon("Book")} Сохранить
        </button>
      </footer>
    </Dialog>
  );
}
export function Ruler({
  value,
  set,
  label = "Оценка в конце ветви",
}: {
  value: number | null;
  set: (cp: number) => void;
  label?: string;
}) {
  const [drag, show] = useState<number | null>(null);
  function commit(v: number) {
    show(null);
    if (v !== value) set(v);
  }
  return (
    <div className="meter">
      <div className="row2">
        <span>{label}</span>
        <output>{fig(drag ?? value)}</output>
      </div>
      <div className="scale">
        <div className="track" />
        <b className="zero" />
        <input
          type="range"
          aria-label="Моя оценка"
          min="-6"
          max="6"
          step="0.1"
          value={(drag ?? value ?? 0) / 100}
          onChange={(e) => show(Math.round(+e.target.value * 100))}
          onPointerUp={(e) => commit(Math.round(+e.currentTarget.value * 100))}
          onKeyUp={(e) => {
            if (drag != null) commit(Math.round(+e.currentTarget.value * 100));
          }}
          onBlur={() => {
            if (drag != null) commit(drag);
          }}
        />
      </div>
      <div className="axis">
        {[-6, -4, -2, 0, 2, 4, 6].map((n) => (
          <button key={n} onClick={() => commit(n * 100)}>
            {n > 0 ? "+" + n : n < 0 ? "−" + Math.abs(n) : "="}
          </button>
        ))}
      </div>
      <div className="row2">
        <span>{disc(true)}Чёрные</span>
        <span>Белые{disc()}</span>
      </div>
    </div>
  );
}
