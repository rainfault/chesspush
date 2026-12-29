import { useEffect, useRef, useState } from "react";
import type { IndexedVariation } from "../navigation";
import type { VariationNode } from "../types";
import type { Position } from "./Board";
import { annotation, formatScore } from "./material";
import { analyzeStudy, writeEvaluation, type Evaluation } from "./stockfish";
import { errorMessage } from "../../api";
import { useEngineProfile } from "../../statistics/EngineProfile";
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
  const { identity, configure } = useEngineProfile();
  const [depth, setDepth] = useState(10);
  const [lines, setLines] = useState(2);
  const [queue, start] = useState<IndexedVariation[] | null>(null);
  const [done, progress] = useState(0);
  const [failure, fail] = useState("");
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
  useEffect(() => {
    fail("");
  }, [identity]);
  useEffect(() => {
    if (!queue || !onMarking) return;
    onMarking(true);
    return () => onMarking(false);
  }, [queue, onMarking]);
  useEffect(() => {
    if (!queue && !target) return;
    fail("");
    const report = (values: Evaluation[]) =>
      onPreview({ node: pos.node, values });
    if (target) report([]);
    let stop: (() => void) | undefined;
    const timer = setTimeout(
      () => {
        stop = analyzeStudy(
          pos.c.initial_fen,
          queue ?? [pos.at],
          depth,
          lines,
          !queue,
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
          (reason) => {
            start(null);
            onPreview(null);
            fail(errorMessage(reason));
          },
        );
      },
      queue ? 0 : 180,
    );
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [queue, target, depth, lines, identity, onPreview]);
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
          <span className="truncate" title={identity?.name}>
            {identity?.name ?? "Движок"}
          </span>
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
      {failure && (
        <div role="alert">
          {failure} <button onClick={configure}>Настроить движок</button>
        </div>
      )}
      {options && (
        <Modal title={identity?.name ?? "Движок"} close={() => settings(false)}>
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
            <button
              className="soft"
              onClick={() => {
                settings(false);
                configure();
              }}
            >
              Выбрать движок
            </button>
            <button className="primary" onClick={() => settings(false)}>
              Готово
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
