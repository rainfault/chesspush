import { useEffect, useRef, useState } from "react";
import type { IndexedVariation } from "../navigation";
import type { VariationNode } from "../types";
import type { Position } from "./Board";
import { annotation, formatScore } from "./material";
import { createEngine, writeEvaluation, type Evaluation } from "./stockfish";
import { Modal, Tool } from "./ui";

// null = switched off; an empty set of moves = waiting for the current search.
export type Preview = { node: VariationNode; values: Evaluation[] };

export function Analysis({
  pos,
  onAnnotation,
  onMarking,
  preview,
  onPreview,
}: {
  pos: Position;
  onAnnotation: (defer?: boolean) => void;
  onMarking?: (running: boolean) => void;
  preview: Preview | null;
  onPreview: (value: Preview | null) => void;
}) {
  const [options, settings] = useState(false);
  const [engine] = useState(createEngine);
  const [depth, setDepth] = useState(10);
  const [lines, setLines] = useState(2);
  const [queue, start] = useState<IndexedVariation[] | null>(null);
  const [done, progress] = useState(0);
  const [failure, fail] = useState(false);
  const save = useRef(onAnnotation);
  save.current = onAnnotation;
  const live = preview !== null;
  const target = live && !queue ? pos.node : null;
  const best = preview?.node === target ? preview.values[0] : undefined;
  const single = pos.index.size === 1;
  const saved = annotation(pos.node);
  const score = best ? formatScore(best.score) : saved.display;
  const scoreDepth = best?.depth ?? Number(saved.depth);
  const remaining = [...pos.index.values()].filter(
    (v) => !annotation(v.node).score,
  );
  useEffect(() => () => engine.dispose(), [engine]);
  useEffect(() => {
    if (!queue || !onMarking) return;
    onMarking(true);
    return () => onMarking(false);
  }, [queue, onMarking]);
  useEffect(() => {
    if (!queue && !target) {
      engine.dispose();
      return;
    }
    fail(false);
    const report = (values: Evaluation[]) =>
      onPreview({ node: pos.node, values });
    if (target) report([]);
    let stop: (() => void) | undefined;
    const timer = setTimeout(
      () => {
        stop = engine.analyze(
          pos.c.initial_fen,
          queue ?? [pos.at],
          depth,
          lines,
          (node, values, n) => {
            if (!queue) {
              report(values);
              return;
            }
            writeEvaluation(node, values[0]);
            save.current(n !== queue.length && n % 16 !== 0);
            progress(n);
            if (n === queue.length) start(null);
          },
          () => {
            start(null);
            onPreview(null);
            fail(true);
          },
          queue ? undefined : report,
        );
      },
      queue ? 0 : 180,
    );
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [queue, target, depth, lines, engine, onPreview]);
  return (
    <section className="engine panel" aria-label="Анализ позиции">
      <header className="line">
        <button
          className="engine-toggle"
          role="switch"
          aria-label="Stockfish"
          aria-checked={live}
          aria-busy={!!target && !best}
          onClick={() =>
            onPreview(live ? null : { node: pos.node, values: [] })
          }
        >
          <i />
        </button>
        <strong className="ceval-score" aria-label="Оценка позиции">
          {score || "—"}
        </strong>
        <div className="ceval-name">
          <span>Stockfish 18</span>
          {scoreDepth > 0 && <span>Глубина {scoreDepth}</span>}
        </div>
        <Tool
          icon="settings"
          label="Настройки движка"
          disabled={!!queue}
          onClick={() => settings(true)}
        />
        {queue ? (
          <button
            className="soft stop"
            aria-label="Остановить разметку"
            onClick={() => start(null)}
          >
            <i />
            {done} / {queue.length}
          </button>
        ) : (
          <button
            className="primary mark"
            disabled={!remaining.length}
            title={
              single
                ? "Оценить позицию"
                : "Оценить позиции без оценки во всей главе, включая варианты"
            }
            onClick={() => {
              progress(0);
              if (live) onPreview({ node: pos.node, values: [] });
              start(remaining);
            }}
          >
            {remaining.length ? "Разметить" : "Размечено"}
          </button>
        )}
      </header>
      {queue && (
        <progress aria-label="Разметка главы" max={queue.length} value={done} />
      )}
      {failure && <div role="alert">Ошибка Stockfish. Повторите анализ.</div>}
      {options && (
        <Modal title="Stockfish 18 Lite" close={() => settings(false)}>
          <label className="field">
            Глубина
            <select
              aria-label="Глубина"
              value={depth}
              onChange={(e) => setDepth(Number(e.target.value))}
            >
              {[6, 8, 10, 12, 14].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Варианты
            <select
              aria-label="Варианты"
              value={lines}
              onChange={(e) => setLines(Number(e.target.value))}
            >
              {[1, 2, 3].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <div className="line end">
            <button className="primary" onClick={() => settings(false)}>
              Готово
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
