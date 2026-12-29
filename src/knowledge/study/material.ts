import { makeSan } from "chessops/san";
import { parseUci } from "chessops/util";
import type { BoardSession } from "../../chess/BoardSession";
import { uciInput } from "../../chess/boardInput";
import type {
  KnowledgeChapter,
  KnowledgeDocument,
  KnowledgeShape,
  VariationNode,
} from "../types";
import { indexChapter } from "../navigation";

export const kinds = [
  "Заметка",
  "Паттерн",
  "Позиция",
  "Теория",
  "Принцип",
  "Алгоритм",
  "Рекомендация",
];
export type Entry = {
  id: string;
  title: string;
  revision: number;
  related: string[];
  metadata: { type: string; tags: string[] };
};
export interface LibraryEntry extends Entry {
  chapter_count: number;
  preview_chapters: Pick<KnowledgeChapter, "id" | "title">[];
  excerpt: string;
}
export interface Example extends KnowledgeChapter {
  focus: string;
}
export type Note = Omit<KnowledgeDocument, "chapters" | "metadata"> &
  Entry & {
    metadata: Record<string, unknown> & { text: string };
    chapters: Example[];
  };

export function note(): Note {
  return {
    id: crypto.randomUUID(),
    kind: "study",
    revision: 0,
    title: "",
    side: "both",
    created_at_ms: 0,
    updated_at_ms: 0,
    chapters: [],
    related: [],
    metadata: { type: kinds[0], tags: [], text: "" },
  };
}
export const norm = (value: string) =>
  value.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");
export type Tags = { tags: string[]; all: boolean; noTags: boolean };
export const anyTags: Tags = { tags: [], all: true, noTags: false };

export function selectedNotes<T extends Entry>(
  notes: T[],
  selection: Tags,
  hits?: Set<string>,
  kind = "",
) {
  const { tags, all, noTags } = selection;
  return notes.filter((n) => {
    if ((kind && n.metadata.type !== kind) || (hits && !hits.has(n.id)))
      return false;
    if (noTags) return !n.metadata.tags.length;
    if (!tags.length) return true;
    const keys = new Set(n.metadata.tags.map(norm));
    return all
      ? tags.every((t) => keys.has(norm(t)))
      : tags.some((t) => keys.has(norm(t)));
  });
}
export function addTags(tags: string[], input: string, known: string[]) {
  const next = new Map(tags.map((t) => [norm(t), t]));
  for (const tag of input
    .split(/[,;\n]/)
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter(Boolean)) {
    if (!next.has(norm(tag)))
      next.set(norm(tag), known.find((t) => norm(t) === norm(tag)) || tag);
  }
  return [...next.values()];
}
export const links = (item: Entry, notes: Entry[]) =>
  notes.filter((n) => item.related.includes(n.id));

export function appendChapters(item: Note, chapters: Example[]) {
  const raw = chapters[0].headers.ChessPushTags;
  if (raw) {
    const tags: unknown = JSON.parse(raw);
    if (!Array.isArray(tags) || tags.some((t) => typeof t !== "string"))
      throw Error("Некорректные теги PGN");
    item.metadata.tags = [
      ...new Map(
        [...item.metadata.tags, ...tags].map((t) => [norm(t), t]),
      ).values(),
    ];
  }
  item.chapters.push(...chapters);
}

export function removeBranch(ch: Example, node: VariationNode) {
  const index = indexChapter(ch);
  const parent = index.get(node.id)?.parentId;
  if (!parent) return;
  const previous = index.get(parent)!.node;
  if (node.id === ch.focus || index.get(ch.focus)?.pathIds.includes(node.id))
    ch.focus = previous.id;
  previous.children = previous.children.filter((n) => n !== node);
  return previous;
}

export function toggleNag(node: VariationNode, num: number) {
  node.nags = node.nags.includes(num)
    ? node.nags.filter((n) => n !== num)
    : [...node.nags.filter((n) => n < 10 !== num < 10), num];
}

const shapeNames = {
  green: ["Зелёная стрелка", "Зелёный кружок"],
  red: ["Красная стрелка", "Красный кружок"],
  blue: ["Синяя стрелка", "Синий кружок"],
  yellow: ["Жёлтая стрелка", "Жёлтый кружок"],
};

export function shapeMarks(shapes: KnowledgeShape[]) {
  if (!shapes.length) return null;
  const groups = new Map<
    KnowledgeShape["brush"],
    { arrow: boolean; circle: boolean }
  >();
  const details: string[] = [];
  let arrows = 0;
  for (const { brush, orig, dest } of shapes) {
    const group = groups.get(brush) ?? { arrow: false, circle: false };
    if (dest) {
      group.arrow = true;
      arrows++;
      details.push(`${shapeNames[brush][0]} ${orig} → ${dest}`);
    } else {
      group.circle = true;
      details.push(`${shapeNames[brush][1]} ${orig}`);
    }
    groups.set(brush, group);
  }
  const circles = shapes.length - arrows;
  return {
    groups,
    details: details.join("\n"),
    label: [arrows && `Стрелки: ${arrows}`, circles && `Кружки: ${circles}`]
      .filter(Boolean)
      .join(" · "),
  };
}

export function toggleShape(node: VariationNode, shape: KnowledgeShape) {
  const other = node.shapes.find(
    (a) => a.orig === shape.orig && a.dest === shape.dest,
  );
  node.shapes = node.shapes.filter((a) => a !== other);
  if (other?.brush !== shape.brush) node.shapes.push(shape);
}

// Only the UCI and author data of draft moves cross the write boundary.
// The shared Rust replay computes canonical FEN, SAN and position keys.
export function play(
  board: BoardSession,
  n: VariationNode,
  editable: boolean,
  ...args: Parameters<BoardSession["play"]>
) {
  const before = board.position;
  const uci = uciInput(board, args[0], args[1], args[2]);
  const next = n.children.find((child) => child.uci === uci);
  if (next || !editable) return next;
  if (!board.play(...args)) return;
  const added: VariationNode = {
    id: `node-${crypto.randomUUID()}`,
    uci,
    san: makeSan(before, parseUci(uci)!),
    fen: board.fen,
    position_key: "",
    ply: n.ply + 1,
    comments: [],
    nags: [],
    shapes: [],
    children: [],
  };
  n.children.push(added);
  return added;
}

const clocks = /\[%(?:clk|emt)\s+\d+:\d+:\d+(?:\.\d+)?\]/g;
export function annotation(n: VariationNode) {
  const [, score = "", depth = ""] =
    n.comments
      .join("\n\n")
      .match(/\[%eval\s+(#?[+-]?\d+(?:\.\d+)?)(?:,(\d+))?\]/) ?? [];
  const text = n.comments
    .map((s) => s.replace(/\[%eval\s+[^\]]+\]/g, "").replace(clocks, ""))
    .filter((s) => s.trim())
    .join("\n\n");
  return { text, score, depth, display: formatScore(score) };
}
export function formatScore(score: string) {
  if (score === "#0" || score === "#-0") return score === "#0" ? "1–0" : "0–1";
  if (!score || score.startsWith("#")) return score;
  return `${Number(score) > 0 ? "+" : ""}${Number(score).toFixed(2).replace(".", ",")}`;
}
export function annotate(n: VariationNode, text: string) {
  const data = n.comments.join(" ");
  n.comments = [
    text.replace(/\[%eval\s+[^\]]+\]/g, "").replace(clocks, ""),
    ...(data.match(clocks) ?? []),
    ...(data.match(/\[%eval\s+[^\]]+\]/g) ?? []),
  ].filter(Boolean);
}
