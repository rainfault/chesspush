import type { DrawShape } from "@lichess-org/chessground/draw";
import { Channel, invoke } from "@tauri-apps/api/core";
import { castlingSide, Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import type { NormalMove } from "chessops/types";
import { kingCastlesTo, makeSquare, parseUci } from "chessops/util";
import type { IndexedVariation } from "../navigation";
import type { VariationNode } from "../types";
import type { Evaluation as EngineEvaluation } from "../../statistics/api";
import { annotation } from "./material";
import { advantage } from "./analysisLine";

export type Evaluation = { score: string; depth: number; move?: NormalMove };
export function studyEvaluation(
  node: VariationNode,
  {
    cp,
    mate,
    terminal_outcome,
    pv,
    depth,
  }: Pick<
    EngineEvaluation,
    "cp" | "mate" | "terminal_outcome" | "pv" | "depth"
  >,
): Evaluation {
  // The shared UCI parser already returns scores from White's perspective.
  if (terminal_outcome) {
    const score =
      terminal_outcome === "white"
        ? "#0"
        : terminal_outcome === "black"
          ? "#-0"
          : "0.00";
    return { depth, score };
  }
  if (mate === null && cp === null) throw Error("Нет оценки позиции");
  const pos = Chess.fromSetup(parseFen(node.fen).unwrap()).unwrap();
  const score = mate === null ? (cp! / 100).toFixed(2) : `#${mate}`;
  const first = parseUci(pv[0] ?? "");
  const move =
    first && "from" in first && pos.isLegal(first) ? first : undefined;
  return { depth, score, move };
}

// Lichess analysis: ui/analyse/src/autoShape.ts and
// ui/lib/src/ceval/winningChances.ts (lila, AGPL-3.0-or-later).
function chances(score: string) {
  if (!score.startsWith("#")) return advantage(score) ?? 0;
  const mate = Number(score.slice(1));
  return (
    Math.sign(mate) * Math.tanh(0.184104 * (21 - Math.min(10, Math.abs(mate))))
  );
}

export function engineShapes(pos: Chess, values: Evaluation[]): DrawShape[] {
  const best = values[0];
  if (!best?.move) return [];
  const shapes: DrawShape[] = [];
  for (const { move, score, depth } of values) {
    if (!move || depth !== best.depth) continue;
    const loss =
      (chances(best.score) - chances(score)) *
      (pos.turn === "white" ? 0.5 : -0.5);
    if (loss < 0 || loss >= 0.2) continue;
    const orig = makeSquare(move.from);
    const castle = castlingSide(pos, move);
    const dest = makeSquare(castle ? kingCastlesTo(pos.turn, castle) : move.to);
    // Alternative promotions can share the same arrow.
    if (shapes.some((s) => s.orig === orig && s.dest === dest)) continue;
    shapes.push(
      move === best.move
        ? { orig, dest, brush: "paleBlue" }
        : {
            orig,
            dest,
            brush: "paleGrey",
            modifiers: { lineWidth: Math.round(12 - loss * 50) },
          },
    );
    if (move.promotion)
      shapes.push({
        orig: dest,
        piece: { role: move.promotion, color: pos.turn, scale: 0.8 },
      });
  }
  return shapes;
}

export function writeEvaluation(node: VariationNode, result: Evaluation) {
  if (!annotation(node).score)
    node.comments.push(`[%eval ${result.score},${result.depth}]`);
}

type Progress = {
  index: number;
  values: EngineEvaluation[];
  finished: boolean;
};

export function analyzeStudy(
  initialFen: string,
  positions: IndexedVariation[],
  depth: number,
  lines: number,
  preview: boolean,
  accept: (
    node: VariationNode,
    values: Evaluation[],
    completed: number,
  ) => void,
  failed: (reason: unknown) => void,
) {
  let closed = false;
  let requestId: string;
  function stop() {
    if (closed) return;
    closed = true;
    void invoke("study_cancel_analysis", { requestId }).catch(() => {});
  }
  function error(reason: unknown) {
    if (closed) return;
    stop();
    failed(reason);
  }
  // Bound IPC size for large chapters. Each batch shares one native process.
  function batch(offset: number) {
    const slice = positions.slice(offset, offset + 128);
    requestId = crypto.randomUUID();
    const progress = new Channel<Progress>();
    progress.onmessage = ({ index, values, finished }) => {
      if (closed) return;
      try {
        const { node } = slice[index];
        const count = offset + index + 1;
        accept(
          node,
          values.map((value) => studyEvaluation(node, value)),
          count,
        );
        if (finished && index + 1 === slice.length) {
          if (count === positions.length) closed = true;
          else batch(count);
        }
      } catch (reason) {
        error(reason);
      }
    };
    void invoke("study_analyze", {
      requestId,
      request: {
        initial_fen: initialFen,
        paths: slice.map((v) => v.pathUci),
        depth,
        lines,
        preview,
      },
      progress,
    }).catch(error);
  }
  batch(0);
  return stop;
}
