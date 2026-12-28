import { describe, expect, it } from "vitest";
import { BoardSession } from "../src/chess/BoardSession";
import type { VariationNode } from "../src/knowledge/types";
import { moveLabel } from "../src/knowledge/navigation";
import { draftOf } from "../src/knowledge/study/api";
import {
  addTags,
  annotate,
  annotation,
  anyTags,
  appendChapters,
  removeBranch,
  toggleNag,
  note,
  play,
  selectedNotes,
  toggleShape,
} from "../src/knowledge/study/material";
import {
  engineShapes,
  writeEvaluation,
} from "../src/knowledge/study/stockfish";
import { analysisLine } from "../src/knowledge/study/analysisLine";

function setup(fen?: string) {
  const session = new BoardSession();
  if (fen) session.loadFen(fen);
  const n = note();
  const root: VariationNode = {
    id: "start",
    ply: 0,
    fen: session.fen,
    position_key: "key",
    uci: null,
    san: null,
    nags: [],
    comments: [],
    shapes: [],
    children: [],
  };
  n.chapters.push({
    title: "План",
    initial_fen: root.fen,
    id: "c",
    focus: root.id,
    headers: {},
    links: [],
    root,
  });
  return { session, n, root };
}

describe("Knowledge studies", () => {
  it("uses the root FEN for black move numbers and keeps castling in conventional UCI", () => {
    const { session, n, root } = setup("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 42");
    const move = play(session, root, true, "e8", "h8")!;
    expect(move.uci).toBe("e8g8");
    expect(moveLabel(move)).toBe("42… O-O");
    session.seek(0);
    expect(play(session, root, true, "e8", "g8")).toBe(move);
    expect(play(session, root, false, "e8", "c8")).toBeUndefined();
    const alternative = play(session, root, true, "e8", "c8")!;
    expect(draftOf(n).chapters[0].nodes.map((v) => [v.id, v.parent])).toEqual([
      ["start", null],
      [move.id, "start"],
      [alternative.id, "start"],
    ]);
  });
  it("keeps the author’s drawings and engine score independent, including a zero score", () => {
    const { n, session, root } = setup();
    root.comments = ["Пример [%clk 0:05:00]"];
    toggleShape(root, { orig: "e2", dest: "e4", brush: "red" });
    const best = { score: "0.00", depth: 10, move: { from: 12, to: 28 } };
    expect(engineShapes(session.position, [best])).toEqual([
      { orig: "e2", dest: "e4", brush: "paleBlue" },
    ]);
    expect(draftOf(n).chapters[0].nodes[0].shapes).toEqual([
      { orig: "e2", dest: "e4", brush: "red" },
    ]);
    writeEvaluation(root, best);
    writeEvaluation(root, { score: "2.00", depth: 14 });
    annotate(root, "Новый текст [%eval #4,10]");
    expect(annotation(root)).toMatchObject({ score: "0.00", depth: "10" });
    expect(root.comments.join(" ")).toContain("[%clk 0:05:00]");
    const child = play(session, root, true, "e2", "e4")!;
    expect(analysisLine([root, child]).map((v) => v.value)).toEqual([0, null]);
  });
  it("accepts untagged text, normalizes arbitrary tag lists and applies AND/OR consistently", () => {
    const text = note();
    text.title = "Алгоритм";
    text.metadata.text = "Сначала шахи.";
    expect(draftOf(text)).toMatchObject({
      title: text.title,
      text: text.metadata.text,
      chapters: [],
    });
    const { n } = setup();
    n.metadata.tags = addTags(
      [],
      [
        "Расчёт",
        "расчет",
        ...Array.from({ length: 80 }, (_, i) => `Тег ${i}`),
      ].join(";"),
      [],
    );
    expect(n.metadata.tags).toHaveLength(81);
    const other = note();
    other.metadata.tags = ["РАСЧЕТ"];
    const notes = [text, n, other];
    const filter = { ...anyTags, tags: ["Расчёт", "Тег 42"] };
    expect(selectedNotes(notes, filter)).toEqual([n]);
    expect(selectedNotes(notes, { ...filter, all: false })).toEqual([n, other]);
    expect(selectedNotes(notes, { ...anyTags, noTags: true })).toEqual([text]);
  });
  it("preserves the sibling variation and resets a removed opening position to its parent", () => {
    const { n, session, root } = setup();
    const first = play(session, root, true, "e2", "e4")!;
    session.seek(0);
    const branch = play(session, root, true, "d2", "d4")!;
    const reply = play(session, branch, true, "d7", "d5")!;
    const chapter = n.chapters[0];
    chapter.focus = reply.id;
    toggleNag(first, 5);
    toggleNag(first, 14);
    toggleNag(first, 1);
    expect(first.nags).toEqual([14, 1]);
    expect(removeBranch(chapter, branch)).toBe(root);
    expect(chapter.focus).toBe(root.id);
    expect(draftOf(n).chapters[0].nodes.map((v) => v.id)).toEqual([
      root.id,
      first.id,
    ]);
  });
  it("merges imported tags only after checking their PGN representation", () => {
    const text = note();
    text.metadata.tags = ["Центр"];
    const chapter = setup().n.chapters[0];
    chapter.headers.ChessPushTags = '["центр",2]';
    expect(() => appendChapters(text, [chapter])).toThrow();
    expect(text.chapters).toHaveLength(0);
    chapter.headers.ChessPushTags = '["центр","План"]';
    appendChapters(text, [chapter]);
    expect(text.metadata.tags).toEqual(["центр", "План"]);
    expect(text.chapters[0]).toBe(chapter);
  });
});
