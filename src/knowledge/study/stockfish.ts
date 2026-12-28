import type { DrawShape } from "@lichess-org/chessground/draw";
import { castlingSide, Chess } from "chessops/chess";
import { parseFen } from "chessops/fen";
import type { NormalMove } from "chessops/types";
import { kingCastlesTo, makeSquare, parseUci } from "chessops/util";
import type { IndexedVariation } from "../navigation";
import type { VariationNode } from "../types";
import script from "stockfish/src/stockfish-18-asm.js?url";
import { annotation } from "./material";
import { advantage } from "./analysisLine";

export type Evaluation = { score: string; depth: number; move?: NormalMove };
function parseInfo(message: string, node: VariationNode) {
  const match = message.match(/^info depth (\d+).*?score (cp|mate) (-?\d+)/);
  if (!match || /bound\b/.test(message)) return;
  const [, depth, type, value] = match;
  const pos = Chess.fromSetup(parseFen(node.fen).unwrap()).unwrap();
  const sign = pos.turn === "white" ? 1 : -1;
  const score =
    type === "cp"
      ? ((sign * Number(value)) / 100).toFixed(2)
      : value === "0"
        ? sign === 1
          ? "#-0"
          : "#0"
        : `#${sign * Number(value)}`;
  const first = parseUci(message.match(/\bpv\s+(\S+)/)?.[1] ?? "");
  const move =
    first && "from" in first && pos.isLegal(first) ? first : undefined;
  return {
    rank: Number(message.match(/ multipv (\d+)/)?.[1] ?? 1),
    value: { depth: Number(depth), score, move },
  };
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

// Keep a ready engine for the next move in this chapter. An interrupted search
// must terminate, as the single-threaded engine cannot handle "stop" while busy.
export function createEngine() {
  let worker: Worker | undefined;
  function dispose() {
    worker?.terminate();
    worker = undefined;
  }
  function analyze(
    initialFen: string,
    positions: IndexedVariation[],
    depth: number,
    lines: number,
    accept: (
      node: VariationNode,
      values: Evaluation[],
      completed: number,
    ) => void,
    failed: () => void,
    preview?: (values: Evaluation[]) => void,
  ) {
    let closed = false;
    let timeout: number;
    function stop() {
      if (closed) return;
      closed = true;
      clearTimeout(timeout);
      dispose();
    }
    function error(reason?: unknown) {
      if (closed) return;
      console.error(
        "Stockfish",
        reason instanceof ErrorEvent
          ? `${reason.message} (${reason.lineno}:${reason.colno})`
          : String(reason),
      );
      stop();
      failed();
    }
    async function run() {
      if (closed) return;
      const fresh = !worker;
      const fish = (worker ??= new Worker(script));
      let i = 0;
      let values: Evaluation[] = [];
      function search() {
        clearTimeout(timeout);
        timeout = window.setTimeout(error, 120000);
        values = [];
        const path = positions[i].pathUci;
        // Use the same search context as an independent analysis of this position.
        fish.postMessage("ucinewgame");
        fish.postMessage(
          `position fen ${initialFen}${path.length ? " moves " + path.join(" ") : ""}`,
        );
        fish.postMessage(`go depth ${depth}`);
      }
      function configure() {
        // The shared document uses standard UCI (e1g1, not e1h1).
        fish.postMessage(`setoption name MultiPV value ${lines}`);
        fish.postMessage("isready");
      }
      fish.onerror = error;
      fish.onmessage = ({ data }: { data: string }) => {
        if (closed) return;
        try {
          if (data === "uciok") configure();
          else if (data === "readyok") search();
          else if (data.startsWith("info depth ")) {
            const parsed = parseInfo(data, positions[i].node);
            if (parsed) {
              values[parsed.rank - 1] = parsed.value;
              if (parsed.rank === lines && values[0]) preview?.([...values]);
            }
          } else if (data.startsWith("bestmove")) {
            if (!values[0]) return error();
            accept(positions[i].node, values, i + 1);
            i++;
            if (i === positions.length) {
              clearTimeout(timeout);
              closed = true;
              fish.onmessage = null;
              fish.onerror = dispose;
            } else search();
          }
        } catch (reason) {
          error(reason);
        }
      };
      timeout = window.setTimeout(error, 15000);
      if (fresh) fish.postMessage("uci");
      else configure();
    }
    void run().catch(error);
    return stop;
  }
  return { analyze, dispose };
}
