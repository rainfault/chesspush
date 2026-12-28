import { parseUci, makeSquare } from "chessops/util";
import type { Role, SquareName } from "chessops/types";
import { BoardSession } from "../chess/BoardSession";
import type { KnowledgeDocument, VariationNode } from "../knowledge/types";
import type { Evaluation, ReplayNode } from "../statistics/api";
import type { Evidence, Grade, OpenReview } from "./api";

export const glyphs: Grade[] = ["??", "?", "?!", "ok", "!?", "!", "!!"];
export const fieldText: Record<Grade, string> = {
  "!!": "Бриллиант",
  "!": "Хороший ход",
  "!?": "Интересный ход",
  ok: "Без замечаний",
  "?!": "Неточность",
  "?": "Ошибка",
  "??": "Зевок",
};
export const fig = (cp?: number | null) =>
  cp == null
    ? "—"
    : (cp > 0 ? "+" : cp < 0 ? "−" : "") +
      (Math.abs(cp) / 100).toFixed(2).replace(".", ",");
export const result = (s: string) =>
  s === "1/2-1/2" ? "½–½" : s.replace("-", "–");
export const control = (game: {
  initial_seconds: number | null;
  increment_seconds: number | null;
  speed: string;
}) =>
  game.initial_seconds == null
    ? game.speed
    : `${game.initial_seconds / 60}+${game.increment_seconds ?? 0}`;
export const letter = (i: number) =>
  i < 26 ? String.fromCharCode(65 + i) : String(i + 1);
export function formatSan(moves: string[], absolute: number) {
  return moves
    .map((m, i) => {
      const ply = absolute + i,
        n = Math.floor(ply / 2) + 1;
      return ply % 2 === 0 ? `${n}.${m}` : i === 0 ? `${n}…${m}` : m;
    })
    .join(" ");
}
interface Entry {
  grade: Grade | null;
  critical: boolean;
  point: number | null;
  tags: string[];
  lines: { end_id: string; guess: number }[];
}
interface StudioData {
  entries: Record<string, Entry>;
  conclusion: string;
}
export interface Line {
  id: string;
  guess: number;
  text: string;
  nodes: VariationNode[];
}
export function reviewModel(review: OpenReview, document: KnowledgeDocument) {
  const meta = document.metadata.studio as StudioData | undefined;
  const nodes = new Map<string, VariationNode>(),
    parents = new Map<string, VariationNode>();
  function visit(n: VariationNode) {
    nodes.set(n.id, n);
    for (const child of n.children) {
      parents.set(child.id, n);
      visit(child);
    }
  }
  const chapter = document.chapters.find((c) => c.id === review.chapter_id);
  if (!chapter) throw new Error("Не найдена глава разбора");
  visit(chapter.root);
  const played = review.game.replay.nodes;
  const rows = played.map((move, p) => {
    const node = nodes.get(review.source_nodes[p]?.node_id);
    if (!node)
      throw new Error(
        "В дереве отсутствует сыгранный ход. Восстанови его в редакторе.",
      );
    const entry = meta?.entries[node.id];
    const lines: Line[] = [];
    for (const item of entry?.lines ?? []) {
      const path: VariationNode[] = [];
      let child = nodes.get(item.end_id);
      while (child && child !== node) {
        path.push(child);
        child = parents.get(child.id);
      }
      if (!child || !path.length) continue;
      path.reverse();
      lines.push({
        id: item.end_id,
        nodes: path,
        text: formatSan(
          path.map((n) => n.san!),
          move.absolute_ply,
        ),
        guess: item.guess,
      });
    }
    return {
      p,
      node,
      move,
      lines,
      mark: p ? formatSan([move.san!], move.absolute_ply - 1) : "Начало",
      grade: entry?.grade ?? null,
      point: entry?.point ?? null,
      critical: entry?.critical ?? false,
      tags: entry?.tags ?? [],
      comment: node.comments.join("\n"),
    };
  });
  const critical = rows.filter((r) => r.critical);
  const missing = rows.filter((r) => r.p && !r.grade).map((r) => r.p);
  return {
    game: review.game,
    document,
    played,
    rows,
    critical,
    missing,
    total: played.length - 1,
    count: critical.reduce((n, r) => n + r.lines.length, 0),
    tags: (document.metadata.tags as string[] | undefined) ?? [],
    conclusion: meta?.conclusion ?? "",
  };
}
export type Model = ReturnType<typeof reviewModel>;
export type Row = Model["rows"][number];
export function initialPly(model: Model, requested?: number) {
  if (requested != null && model.rows[requested]) return requested;
  return model.missing[0] ?? model.critical[0]?.p ?? model.total;
}
export function notationPairs(played: ReplayNode[], end: number) {
  const pairs: { number: number; white?: number; black?: number }[] = [];
  for (let p = 1; p <= end; p++) {
    const absolute = played[p].absolute_ply,
      number = Math.ceil(absolute / 2);
    if (pairs.at(-1)?.number !== number) pairs.push({ number });
    pairs.at(-1)![absolute % 2 ? "white" : "black"] = p;
  }
  return pairs;
}
export function boardAt(
  played: ReplayNode[],
  p: number,
  extra: string[],
  flip: boolean,
) {
  const session = new BoardSession();
  session.loadReplay(played.slice(Math.max(0, p - 1), p + 1));
  for (const raw of extra) {
    const move = parseUci(raw);
    if (
      !move ||
      !("from" in move) ||
      !session.play(makeSquare(move.from), makeSquare(move.to), move.promotion)
    )
      throw new Error("Недопустимое продолжение");
  }
  if (flip) session.flip();
  return session;
}
export function moveFromBoard(
  session: BoardSession,
  orig: SquareName,
  dest: SquareName,
  promotion?: Role,
) {
  const copy = new BoardSession();
  copy.loadFen(session.fen);
  if (!copy.play(orig, dest, promotion)) return null;
  return cleanSan(copy.sanMoves[0]);
}
const cleanSan = (s: string) => s.split(" ").at(-1)!;
export function parseLine(row: Row, text: string) {
  const session = new BoardSession();
  const raw = text
    .trim()
    .replaceAll("…", "...")
    .replaceAll("0-0", "O-O")
    .replaceAll("O-O-0", "O-O-O");
  if (!raw) return { san: [], uci: [], problem: "" };
  try {
    if (/[\[\]{}();*$]|(?:^|\s)(1-0|0-1|1\/2-1\/2)(?:\s|$)/.test(raw))
      throw Error();
    session.loadPgn(`[FEN "${row.move.fen}"]\n\n${raw}`);
    if (!session.total) throw Error();
    return {
      san: session.sanMoves.map(cleanSan),
      uci: session.uciMoves,
      problem: "",
    };
  } catch {
    return { san: [], uci: [], problem: "Проверь запись и порядок ходов" };
  }
}
export function variation(fen: string, uci: string[]) {
  const session = new BoardSession();
  session.loadFen(fen);
  for (const raw of uci) {
    const m = parseUci(raw);
    if (
      !m ||
      !("from" in m) ||
      !session.play(makeSquare(m.from), makeSquare(m.to), m.promotion)
    )
      break;
  }
  return { san: session.sanMoves.map(cleanSan), uci: session.uciMoves };
}
export const evalCp = (v?: Evaluation) => {
  if (!v?.complete || v.bound) return null;
  if (v.terminal_outcome)
    return v.terminal_outcome === "draw"
      ? 0
      : v.terminal_outcome === "white"
        ? 1000
        : -1000;
  return v.mate ? Math.sign(v.mate) * 1000 : v.cp;
};
export function estimate(v?: Evaluation) {
  if (!v?.complete || v.bound) return "—";
  if (v.terminal_outcome)
    return v.terminal_outcome === "draw"
      ? "½–½"
      : v.terminal_outcome === "white"
        ? "1–0"
        : "0–1";
  return v.mate ? `#${v.mate}` : fig(v.cp);
}
export type Scores = Record<string, Evidence>;
export function agreement(model: Model, scores: Scores) {
  const compared = model.rows.filter(
    (r) => r.grade && scores[r.node.id]?.grade,
  );
  const differences = compared.filter(
    (r) => r.grade !== scores[r.node.id].grade,
  );
  return {
    compared: compared.length,
    differences,
    matched: compared.length - differences.length,
  };
}
