import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { indexChapter, moveInfo, moveLabel } from "../navigation";
import { COMMON_NAGS, nagLabel, notationProjection } from "../presentation";
import type { VariationNode } from "../types";
import { annotation, shapeMarks, type Note, type Example } from "./material";
import { Icon } from "./ui";
export type Cursor = { chapter?: string; node?: string; lineEnd?: string };
export const Active = createContext(false);
export function position(note: Note, cursor: Cursor) {
  const c =
    note.chapters.find((ch) => ch.id === cursor.chapter) ?? note.chapters[0];
  if (!c) return null;
  const index = indexChapter(c);
  const at =
    index.get(cursor.node || "") ?? index.get(c.focus) ?? index.get(c.root.id)!;
  const node = at.node;
  const previous = at.parentId ? index.get(at.parentId)!.node : undefined;
  // Keep the selected variation when seeking back across its fork on the chart.
  const pinned = cursor.lineEnd ? index.get(cursor.lineEnd) : undefined;
  let end = pinned?.pathIds.includes(node.id) ? pinned.node : node;
  while (end.children[0]) end = end.children[0];
  const line = [
    ...index.get(end.id)!.pathIds.map((id) => index.get(id)!.node),
    end,
  ];
  return { c, index, at, node, previous, end, note, line };
}
export type Position = NonNullable<ReturnType<typeof position>>;
type MoveProps = { pos: Position; set: (cursor: Cursor) => void };
export const to = (c: Example, n?: VariationNode): Cursor => ({
  chapter: c.id,
  node: n?.id,
});
export function step(pos: Position, direction: number) {
  const n = pos.line[pos.line.indexOf(pos.node) + direction];
  return { ...to(pos.c, n ?? pos.node), lineEnd: pos.end.id };
}
export function useArrows(
  pos: Position | null,
  set: (cursor: Cursor) => void,
  enabled = true,
) {
  const active = useContext(Active);
  useEffect(() => {
    if (!active || !enabled || !pos) return;
    function key(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented ||
        !pos ||
        document.querySelector("dialog[open],:popover-open") ||
        (e.target as HTMLElement)?.closest(
          "input,textarea,select,summary,[contenteditable]",
        )
      )
        return;
      if (e.key === "ArrowLeft") set(step(pos, -1));
      else if (e.key === "ArrowRight") set(step(pos, 1));
      else if (e.key === "Home") set(to(pos.c, pos.c.root));
      else if (e.key === "End") set(to(pos.c, pos.end));
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
}

export function Score({ node }: { node: VariationNode }) {
  const { display, depth } = annotation(node);
  return display ? (
    <strong
      className="score"
      title={depth ? `Глубина ${depth}` : "Оценка позиции"}
    >
      {display}
    </strong>
  ) : null;
}

function comment(n: VariationNode) {
  return [n.starting_comments?.join(" "), annotation(n).text]
    .filter(Boolean)
    .join("\n")
    .trim();
}
function Shapes({ marks }: { marks: ReturnType<typeof shapeMarks> }) {
  if (!marks) return null;
  return (
    <span
      className="shape-mark"
      role="img"
      aria-label={marks.label}
      title={marks.details}
    >
      {Array.from(marks.groups, ([brush, { arrow, circle }]) => (
        <span key={brush} data-brush={brush}>
          <Icon
            name={arrow ? (circle ? "shapes" : "diagonal") : "circle"}
            size={15}
          />
        </span>
      ))}
    </span>
  );
}

function figurine(node: VariationNode) {
  const san = node.san ?? "";
  // Only replace the piece letter, including the promoted piece in e.g. exd8=Q+.
  const piece = san.match(/^[KQRBN]|(?<==)[QRBN]/);
  if (piece?.index === undefined) return san;
  return (
    <>
      {san.slice(0, piece.index)}
      <i aria-hidden className={`fig fig-${piece[0]} ${moveInfo(node).side}`} />
      {san.slice(piece.index + 1)}
    </>
  );
}

export function Notation({
  pos,
  set,
  branches,
  comments,
  scores,
}: MoveProps & {
  branches: boolean;
  comments: boolean;
  scores: boolean;
}) {
  const { node, c, index } = pos;
  const box = useRef<HTMLDivElement>(null);
  const centerOnOpen = useRef(true);
  const [intro, expand] = useState(false);
  const rootText = comments && !!comment(c.root);
  const [limit, extend] = useState(500);
  const { tokens, remaining } = notationProjection(
    c,
    branches ? new Set(index.keys()) : new Set(),
    Math.max(limit, Array.from(index.keys()).indexOf(node.id) + 1),
  );
  const rows: {
    number: number;
    white?: VariationNode;
    black?: VariationNode;
    lines: ReactNode[][];
  }[] = [];
  let line: ReactNode[] = [];
  let previous: VariationNode | undefined;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const reveal = () => {
      if (!el.clientHeight) return;
      const selected = el.querySelector<HTMLElement>(".san[aria-current]");
      if (!selected) el.scrollTop = 0;
      else {
        const { top, bottom } = el.getBoundingClientRect();
        if (centerOnOpen.current) {
          const move = selected.getBoundingClientRect();
          const target = move.top - (el.clientHeight - move.height) / 2;
          const row = Array.from(el.children).find(
            (r) => r.getBoundingClientRect().bottom > target,
          );
          if (row) el.scrollTop += row.getBoundingClientRect().top - top;
        }
        const move = selected.getBoundingClientRect();
        if (move.top < top || move.bottom > bottom)
          el.scrollTop += move.top - top - el.clientHeight / 3;
      }
      centerOnOpen.current = false;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    reveal();
    return () => observer.disconnect();
  }, [node.id, branches, comments]);
  function prose(n?: VariationNode) {
    if (!n || !comments) return null;
    const value = comment(n);
    if (!value) return null;
    return (
      <button
        className="node-comment"
        onClick={() => set(to(c, n))}
        key={n.id + "-text"}
      >
        {value}
      </button>
    );
  }
  function move(n: VariationNode, prefix?: string) {
    const text = comment(n);
    const label = moveLabel(n);
    const marks = shapeMarks(n.shapes);
    const description = [...n.nags.map(nagLabel), marks?.details]
      .filter(Boolean)
      .join("\n");
    return (
      <button
        key={n.id}
        className="san"
        data-knowledge-node={n.id}
        aria-label={label}
        aria-current={n.id === node.id ? "step" : undefined}
        onClick={() => set(to(c, n))}
        title={[text || label, marks?.details].filter(Boolean).join("\n")}
        aria-description={description || undefined}
      >
        <span className="move-face">
          {prefix && <small>{prefix}</small>}
          {figurine(n)}
        </span>
        {n.nags.map((nag) => (
          <span
            key={nag}
            className="move-nag"
            data-nag={nag}
            title={COMMON_NAGS.find(([id]) => id === nag)?.[2]}
          >
            {nagLabel(nag)}
          </span>
        ))}
        <Shapes marks={marks} />
        {text && (!comments || (prefix !== undefined && n !== node)) && (
          <Icon name="comment" size={12} />
        )}
        {scores && <Score node={n} />}
      </button>
    );
  }
  for (const t of tokens) {
    if (t.type === "branches") continue;
    if (t.type === "move" && t.depth === 0) {
      const { number, side } = moveInfo(t.node);
      const last = rows.at(-1);
      // When White has a variation or a comment, resume the main line with 19… etc.
      if (
        last?.number !== number ||
        last.lines.length ||
        (last.white && comments && comment(last.white))
      )
        rows.push({ number, lines: [] });
      rows.at(-1)![side] = t.node;
    } else if (t.type === "open" && t.depth === 1) {
      line = [];
      rows.at(-1)!.lines.push(line);
      previous = undefined;
    } else if (t.type === "move") {
      const { side, prefix } = moveInfo(t.node);
      line.push(move(t.node, previous && side === "black" ? "" : prefix));
      if (t.node === node) line.push(prose(t.node));
      previous = t.node;
    } else if (t.depth > 1) {
      line.push(t.type === "open" ? " (" : ") ");
      previous = undefined;
    }
  }
  return (
    <div ref={box} className="notation scroll" aria-label="Варианты">
      {rows.length > 0 &&
        (c.root.shapes.length > 0 ||
          rootText ||
          (scores && annotation(c.root).score)) && (
          <>
            <div className="intro line">
              <button
                className="root-mark grow line"
                onClick={() => set(to(c, c.root))}
                aria-current={node === c.root ? "step" : undefined}
              >
                Исходная позиция <Shapes marks={shapeMarks(c.root.shapes)} />
                {scores && <Score node={c.root} />}
              </button>
              {rootText && (
                <button
                  aria-label="Комментарий к исходной позиции"
                  aria-expanded={intro}
                  onClick={() => expand(!intro)}
                >
                  <Icon name="comment" size={14} />
                  <Icon name={intro ? "up" : "down"} size={14} />
                </button>
              )}
            </div>
            {intro && prose(c.root)}
          </>
        )}
      {!rows.length && (
        <>
          <div className="root-only line">
            Исходная позиция <Shapes marks={shapeMarks(c.root.shapes)} />
          </div>
          {prose(c.root)}
        </>
      )}
      {rows.map((r) => (
        <div key={(r.white ?? r.black)!.id}>
          <div className="ply-row">
            <span className="move-no">{r.number}</span>
            {r.white ? move(r.white) : <span className="ellipsis">…</span>}
            {r.black && move(r.black)}
          </div>
          {prose(r.white)}
          {prose(r.black)}
          {branches && r.lines.length > 0 && (
            <div className="variation">
              {r.lines.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>
      ))}
      {remaining && (
        <button onClick={() => extend(tokens.length + 500)}>
          Показать ещё
        </button>
      )}
    </div>
  );
}
