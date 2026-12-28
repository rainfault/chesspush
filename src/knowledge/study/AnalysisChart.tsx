import { useState, type MouseEvent, type ReactNode } from "react";
import { moveLabel } from "../navigation";
import { nagLabel } from "../presentation";
import type { VariationNode } from "../types";
import type { Position } from "./Board";
import { analysisLine } from "./analysisLine";
import { Icon, Modal, Tool } from "./ui";

type Point = ReturnType<typeof analysisLine>[number];
const layers = {
  accuracy: "Точность",
  material: "Материал",
  depth: "Глубина",
} as const;
type Layer = keyof typeof layers;
const layerKeys = Object.keys(layers) as Layer[];

// SVG coordinates use the full width of the line, including gaps in the PGN.
function series(values: (number | null)[], name: string) {
  const paths = [];
  for (let i = 0; i < values.length;) {
    if (values[i] == null) {
      i++;
      continue;
    }
    const start = i;
    const x = (n: number) => (1000 * n) / (values.length - 1);
    let d = `M${x(i)} ${values[i]}`;
    while (++i < values.length && values[i] != null)
      d += ` L${x(i)} ${values[i]}`;
    if (i === start + 1) d += " l0.01 0";
    paths.push(
      <g key={start}>
        {name === "evaluation" && i > start + 1 && (
          <path className="advantage-area" d={`${d} V50 H${x(start)} Z`} />
        )}
        <path
          className={`trace ${name}`}
          d={d}
          vectorEffect="non-scaling-stroke"
        />
      </g>,
    );
  }
  return paths;
}

function GameScore({ pos, points }: { pos: Position; points: Point[] }) {
  const { White, Black, Result } = pos.c.headers;
  const main = points.every(
    ({ node }, i) => !i || points[i - 1].node.children[0] === node,
  );
  const result =
    main && Result && Result !== "*"
      ? Result.replace("1/2-1/2", "½–½").replace("-", "–")
      : "—";
  const side = (name: string, white: boolean) => {
    const moves = points
      .slice(1)
      .filter((p) => (p.node.fen.split(" ")[1] === "b") === white);
    return (
      <div>
        <strong>
          {name && name !== "?" ? name : white ? "Белые" : "Чёрные"}
        </strong>
        <div className="muted">
          Ходов: {moves.length} · С оценкой:{" "}
          {moves.filter((p) => p.value != null).length}
        </div>
      </div>
    );
  };
  return (
    <div className="game-score scroll">
      {side(White, true)}
      <b>{result}</b>
      {side(Black, false)}
    </div>
  );
}

export function AnalysisChart({
  pos,
  seek,
  exportGame,
  empty,
}: {
  pos: Position;
  seek: (node: VariationNode) => void;
  exportGame: () => void;
  empty: ReactNode;
}) {
  const points = analysisLine(pos.line, pos.c.headers.TimeControl);
  const [tab, select] = useState("eval");
  const [folded, fold] = useState(false);
  const [large, enlarge] = useState(false);
  const [hover, point] = useState<number | null>(null);
  const [overlays, show] = useState<Layer[]>([]);
  const [settings, configure] = useState(false);
  const [stages, phases] = useState(true);
  const [marks, signs] = useState(true);
  const evaluated = points.filter((p) => p.value !== null).length;
  const hasTime = points.some((p) => p.seconds != null);
  if (points.length < 2 || (evaluated < 2 && !hasTime)) return empty;
  const view = folded
    ? ""
    : tab === "time" && !hasTime
      ? "eval"
      : tab === "eval" && evaluated < 2
        ? "time"
        : tab;
  const timed = view === "time";
  const last = points.length - 1;
  const x = (i: number) => `${(100 * i) / last}%`;
  const y = (value: number) => 50 - 45 * value;
  const active = pos.line.indexOf(pos.node);
  const at = hover != null && hover <= last ? hover : active;
  const selected = points[at];
  const maxDepth = Math.max(1, ...points.map((p) => Number(p.depth) || 0));
  const maxTime = Math.max(1, ...points.map((p) => p.seconds ?? 0));
  const label = moveLabel(selected.node);
  const time =
    selected.seconds != null
      ? selected.seconds.toLocaleString("ru-RU") + " с"
      : "—";
  const value = timed ? time : selected.display || "—";
  const place = (event: MouseEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(
        last,
        Math.round(((event.clientX - rect.left) * last) / rect.width),
      ),
    );
  };
  function choose(name: string) {
    point(null);
    if (name === view) fold(true);
    else select(name);
  }
  function overlay(k: Layer, p: Point) {
    if (k === "accuracy")
      return p.accuracy == null ? null : 95 - 0.9 * p.accuracy;
    if (k === "depth")
      return p.depth ? 95 - (90 * Number(p.depth)) / maxDepth : null;
    return y(Math.tanh(0.184104 * p.material));
  }
  function reading(k: Layer) {
    if (k === "accuracy")
      return selected.accuracy != null
        ? Math.round(selected.accuracy) + "%"
        : "—";
    if (k === "depth") return selected.depth || "—";
    return (selected.material > 0 ? "+" : "") + selected.material;
  }
  return (
    <section
      className={
        "analysis-history" +
        (view ? "" : " folded") +
        (large ? " enlarged" : "")
      }
      aria-label="Анализ главы"
    >
      <div className="chart-tabs">
        <button
          aria-pressed={view === "eval"}
          disabled={evaluated < 2}
          onClick={() => choose("eval")}
          aria-label="Компьютерный анализ"
        >
          <span>Компьютерный </span>анализ
        </button>
        <button
          aria-pressed={timed}
          disabled={!hasTime}
          onClick={() => choose("time")}
          title={hasTime ? undefined : "В PGN нет времени на ход"}
          aria-label="Время на ход"
        >
          Время<span> на ход</span>
        </button>
        <button aria-pressed={view === "score"} onClick={() => choose("score")}>
          Счёт
        </button>
        <button aria-label="Поделиться и экспортировать" onClick={exportGame}>
          <span>Поделиться и экспортировать</span>
          <b>Экспорт</b>
        </button>
        <button
          className="chart-toggle"
          aria-expanded={!folded}
          aria-label={folded ? "Показать анализ" : "Скрыть анализ"}
          onClick={() => {
            point(null);
            fold(!folded);
          }}
        >
          {folded ? (
            "Показать анализ"
          ) : (
            <>
              Скрыть<span> анализ</span>
            </>
          )}
          <Icon name={folded ? "up" : "down"} size={16} />
        </button>
      </div>
      {view === "score" ? (
        <GameScore pos={pos} points={points} />
      ) : (
        view && (
          <div className="chart-paper">
            <div
              className="eval-plot"
              role="slider"
              aria-label={timed ? "Время по ходам" : "График оценок"}
              aria-valuemin={0}
              aria-valuemax={last}
              aria-valuenow={active}
              aria-valuetext={`${moveLabel(pos.node)} · ${timed ? (points[active].seconds ?? "—") : points[active].display || "—"}`}
              tabIndex={0}
              onMouseMove={(e) => point(place(e))}
              onMouseLeave={() => point(null)}
              onClick={(e) => seek(points[place(e)].node)}
              onKeyDown={(e) => {
                const i =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? last
                      : ["ArrowLeft", "ArrowDown"].includes(e.key)
                        ? active - 1
                        : ["ArrowRight", "ArrowUp"].includes(e.key)
                          ? active + 1
                          : null;
                if (i == null) return;
                e.preventDefault();
                point(null);
                seek(points[Math.min(last, Math.max(0, i))].node);
              }}
            >
              {stages &&
                points.map(
                  (p, i) =>
                    p.phase && (
                      <div
                        key={i}
                        style={{ left: x(i) }}
                        className={
                          "stage" + (i / last > 0.85 ? " trailing" : "")
                        }
                      >
                        <span>{p.phase}</span>
                      </div>
                    ),
                )}
              <svg
                viewBox="0 0 1000 100"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient
                    id="advantage-fill"
                    gradientUnits="userSpaceOnUse"
                    x1="0"
                    x2="0"
                    y1="0"
                    y2="100"
                  >
                    <stop offset="0%" stopColor="var(--advantage)" />
                    <stop offset="50%" stopColor="var(--advantage)" />
                    <stop offset="50%" stopColor="var(--disadvantage)" />
                    <stop offset="100%" stopColor="var(--disadvantage)" />
                  </linearGradient>
                </defs>
                {timed ? (
                  points.map((p, i) => {
                    if (p.seconds == null) return null;
                    const height = Math.max(0.5, (45 * p.seconds) / maxTime);
                    const width = Math.min(20, 760 / last);
                    const white = p.node.fen.split(" ")[1] === "b";
                    return (
                      <rect
                        key={i}
                        className={white ? "spent white" : "spent black"}
                        x={(1000 * i) / last - width / 2}
                        y={white ? 50 - height : 50}
                        width={width}
                        height={height}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })
                ) : (
                  <>
                    {series(
                      points.map((p) => (p.value == null ? null : y(p.value))),
                      "evaluation",
                    )}
                    {overlays.map((k) => (
                      <g key={k}>
                        {series(
                          points.map((p) => overlay(k, p)),
                          k,
                        )}
                      </g>
                    ))}
                  </>
                )}
              </svg>
              {marks &&
                !timed &&
                points.map(({ node }, i) => {
                  const nag = node.nags.find((n) => n > 0 && n <= 6);
                  return (
                    nag && (
                      <span
                        key={node.id}
                        className={"plot-nag nag-" + nag}
                        style={{ left: x(i) }}
                      >
                        {nagLabel(nag)}
                      </span>
                    )
                  );
                })}
              <i className="plot-cursor" style={{ left: x(active) }} />
              {hover != null && (
                <i className="plot-hover" style={{ left: x(at) }} />
              )}
              {!timed && selected.value != null && (
                <i
                  className="plot-dot"
                  style={{ left: x(at), top: y(selected.value) + "%" }}
                />
              )}
              {hover != null && (
                <div
                  className="plot-hint"
                  style={{ left: `clamp(72px,${x(at)},100% - 72px)` }}
                >
                  {label} <strong>{value}</strong>
                </div>
              )}
            </div>
            <Tool
              className={
                "tool chart-settings" +
                (!timed && (points[last].value ?? 0) > 0.4 ? " lowered" : "")
              }
              label="Настройки графика"
              icon="cogs"
              onClick={() => configure(true)}
            />
            <div className="chart-legend line">
              {!timed &&
                layerKeys.map((k) => (
                  <button
                    key={k}
                    className={k}
                    aria-pressed={overlays.includes(k)}
                    aria-label={k === "depth" ? "Глубина анализа" : layers[k]}
                    disabled={!points.some((p) => overlay(k, p) != null)}
                    onClick={() =>
                      show(
                        overlays.includes(k)
                          ? overlays.filter((a) => a !== k)
                          : [...overlays, k],
                      )
                    }
                  >
                    {layers[k]}
                    {overlays.includes(k) && <b>{reading(k)}</b>}
                  </button>
                ))}
              <div className="plot-value">
                {label} <strong>{value}</strong>
              </div>
              <Tool
                icon={large ? "close" : "expand"}
                label={large ? "Уменьшить график" : "Развернуть график"}
                onClick={() => enlarge(!large)}
              />
            </div>
          </div>
        )
      )}
      {settings && (
        <Modal title="Настройки графика" close={() => configure(false)}>
          <label className="line">
            <input
              type="checkbox"
              checked={stages}
              onChange={() => phases(!stages)}
            />
            Стадии партии
          </label>
          <label className="line">
            <input
              type="checkbox"
              checked={marks}
              onChange={() => signs(!marks)}
            />
            Знаки ходов
          </label>
          <div className="line end">
            <button className="primary" onClick={() => configure(false)}>
              Готово
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
