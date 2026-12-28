import { parseFen } from "chessops/fen";
import { parseComment } from "chessops/pgn";
import { SquareSet } from "chessops/squareSet";
import type { Board } from "chessops/board";
import type { VariationNode } from "../types";
import { annotation } from "./material";

// Draft chart projection of statistics/chess.rs (scalachess Divider e3f7eb8,
// © 2012–2014 Thibault Duplessis, MIT) and statistics/metrics.rs (lila
// ad760137, AGPL-3.0-or-later). See THIRD_PARTY.md.
function mixedScore(y: number, white: number, black: number) {
  switch (10 * white + black) {
    case 1:
      return 1 + y;
    case 2:
      return y < 6 ? 8 - y : 0;
    case 3:
    case 4:
      return y < 7 ? 10 - y : 0;
    case 10:
      return 9 - y;
    case 11:
      return 5 + Math.abs(4 - y);
    case 12:
      return 11 - y;
    case 13:
      return 12 - y;
    case 20:
      return y > 2 ? y : 0;
    case 21:
      return 3 + y;
    case 22:
      return 7;
    case 30:
    case 40:
      return y > 1 ? 2 + y : 0;
    case 31:
      return 4 + y;
    default:
      return 0;
  }
}

function isMiddle(board: Board) {
  if (
    board.white.intersect(SquareSet.backrank("white")).size() < 4 ||
    board.black.intersect(SquareSet.backrank("black")).size() < 4
  )
    return true;
  let score = 0;
  for (let rank = 0; rank < 7; rank++) {
    for (let file = 0; file < 7; file++) {
      const box = new SquareSet(0x303, 0).shl64(rank * 8 + file);
      score += mixedScore(
        rank + 1,
        board.white.intersect(box).size(),
        board.black.intersect(box).size(),
      );
    }
  }
  return score > 150;
}

function facts(node: VariationNode) {
  const { board } = parseFen(node.fen).unwrap();
  const pieces = board.occupied.size() - board.pawn.size() - board.king.size();
  let material = 0;
  const weight = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
  for (const [, piece] of board)
    material += weight[piece.role] * (piece.color === "white" ? 1 : -1);
  return {
    material,
    middle: pieces <= 10 || isMiddle(board),
    end: pieces <= 6,
  };
}

// Lichess's signed winning chances, from White's point of view. A missing
// evaluation has no ordinate; it must not be plotted as equality.
export function advantage(score: string) {
  if (/^#[+-]?\d+$/.test(score)) return score.startsWith("#-") ? -1 : 1;
  if (!score.trim() || !Number.isFinite(Number(score))) return null;
  return Math.tanh(0.184104 * Math.min(10, Math.max(-10, Number(score))));
}

function accuracy(before: number | null, after: number | null, white: boolean) {
  if (before == null || after == null) return null;
  const loss = (before - after) * (white ? 50 : -50);
  if (loss <= 0) return 100;
  return Math.min(
    100,
    Math.max(
      0,
      103.1668100711649 * Math.exp(-0.04354415386753951 * loss) -
        3.166924740191411 +
        1,
    ),
  );
}

export function analysisLine(nodes: VariationNode[], timeControl?: string) {
  const tc = timeControl?.match(/^(\d+)(?:\+(\d+))?$/);
  const base =
    tc && nodes[0].fen.endsWith(" 0 1") && nodes[0].fen.split(" ")[1] === "w"
      ? Number(tc[1])
      : undefined;
  const clocks: (number | undefined)[] = [base, base];
  let previous: number | null = null;
  let middle = false,
    end = false;
  return nodes.map((node, i) => {
    const { score, display, depth } = annotation(node);
    const value = advantage(score);
    const side = node.fen.split(" ")[1] === "b" ? 1 : 0;
    const { material, middle: entersMiddle, end: entersEnd } = facts(node);
    let phase = "";
    if (!end && entersEnd) phase = "Эндшпиль";
    else if (!middle && entersMiddle) phase = "Миттельшпиль";
    else if (!i) phase = "Дебют";
    middle ||= entersMiddle;
    end ||= entersEnd;
    const { emt, clock } = parseComment(node.comments.join(" "));
    const prior = clocks[side];
    let seconds = i ? emt : undefined;
    if (i && seconds == null && tc && clock != null && prior != null) {
      const spent = prior + Number(tc[2] ?? 0) - clock;
      if (spent >= 0) seconds = spent;
    }
    if (i) clocks[side] = clock;
    const point = {
      node,
      value,
      display,
      depth,
      phase,
      seconds,
      material,
      accuracy: accuracy(previous, value, side === 1),
    };
    previous = value;
    return point;
  });
}
