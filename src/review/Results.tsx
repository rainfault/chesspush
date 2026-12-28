import { useState, type MouseEvent, type ReactNode } from "react";
import { Glyph, icon, Mini, Tags } from "./Controls";
import {
  agreement,
  control,
  estimate,
  evalCp,
  fieldText,
  fig,
  formatSan,
  letter,
  result,
  variation,
  type Model,
  type Row,
  type Scores,
} from "./model";
import { openingName } from "./openings";
import type { ComparisonState } from "./useReview";

export type View = "chart" | "expanded" | "lines" | "card";
interface Common {
  model: Model;
  row: Row;
  seek: (p: number) => void;
  inspect: (i: number) => void;
  change: (view: View) => void;
}
export function EngineStatus({
  state,
  settings,
}: {
  state: ComparisonState;
  settings: () => void;
}) {
  const { progress, paused, failure, cancel, resume, name } = state;
  if (!failure && !paused && !progress) return null;
  return (
    <div className="engine-status" role="status">
      {icon("Cpu", 16)} {name} · {paused ? "Пауза" : failure || progress}
      {paused || failure ? (
        <>
          <button className="link" onClick={resume}>
            {paused ? "Продолжить" : "Повторить"}
          </button>
          <button onClick={settings}>Настроить движок</button>
        </>
      ) : (
        <button onClick={cancel}>Остановить</button>
      )}
    </div>
  );
}
interface PlotProps {
  model: Model;
  row: Row;
  scores: Scores;
  at: Row;
  visible: boolean[];
  hover: (n: number | null) => void;
  seek: (n: number) => void;
}
function Plot({ model, row, scores, at, visible, hover, seek }: PlotProps) {
  const [mine, cpu, marks] = visible;
  const rows = model.rows.slice(1),
    end = model.total;
  const x = (n: number) => (end <= 1 ? 50 : (100 * (n - 1)) / (end - 1));
  const position = (e: MouseEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    return Math.min(
      end,
      Math.max(1, 1 + Math.round(((end - 1) * (e.clientX - b.left)) / b.width)),
    );
  };
  const sf = (r: Row) => evalCp(scores[r.node.id]?.evaluation);
  const values = rows.flatMap((r) => [r.point ?? 0, sf(r) ?? 0]);
  const bound = (n: number) =>
    [100, 300, 600, 1000].find((v) => v >= n) ?? 1000;
  const bottom = -bound(-Math.min(...values)),
    top = bound(Math.max(...values));
  const scale = (v: number) => Math.asinh(v * 0.0054);
  const y = (v: number) =>
    2 +
    (96 * (scale(top) - scale(Math.max(bottom, Math.min(top, v))))) /
      (scale(top) - scale(bottom));
  function line(cls: string, value: (r: Row) => number | null) {
    const points = rows
      .flatMap((r) => {
        const v = value(r);
        return v == null ? [] : [`${x(r.p) * 10},${y(v) * 4}`];
      })
      .join(" ");
    return (
      <polyline
        className={cls}
        fill="none"
        points={points}
        stroke="currentColor"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    );
  }
  const step = Math.max(2, Math.ceil(end / 22) * 2);
  return (
    <div className="plotbox">
      <div
        className="plot"
        onMouseMove={(e) => hover(position(e))}
        onMouseLeave={() => hover(null)}
        onClick={(e) => seek(position(e))}
      >
        {[-1000, -600, -300, -100, 0, 100, 300, 600, 1000]
          .filter((n) => n >= bottom && n <= top)
          .map((n) => (
            <div
              key={n}
              className={"horizontal" + (!n ? " mid" : "")}
              style={{ top: y(n) + "%" }}
            >
              <span>
                {n > 0 ? "+" : ""}
                {n / 100}
              </span>
            </div>
          ))}
        {rows
          .filter((r) => r.move.absolute_ply % step === 1)
          .map((r) => (
            <div key={r.p} className="vgrid" style={{ left: x(r.p) + "%" }}>
              {Math.abs(r.p - at.p) > 1 && (
                <span>{Math.ceil(r.move.absolute_ply / 2)}</span>
              )}
            </div>
          ))}
        {marks &&
          model.critical
            .filter((r) => r.p)
            .map((r) => (
              <div
                className="eventline"
                key={r.p}
                style={{ left: x(r.p) + "%" }}
              />
            ))}
        {!!row.p && (
          <div className="cursorline" style={{ left: x(row.p) + "%" }} />
        )}
        {!!at.p && at !== row && (
          <div className="hoverline" style={{ left: x(at.p) + "%" }} />
        )}
        <svg
          viewBox="0 0 1000 400"
          preserveAspectRatio="none"
          aria-label="График оценок партии"
        >
          {cpu && line("cpu", sf)}
          {mine && line("mine", (r) => r.point)}
        </svg>
        {mine &&
          rows.map(
            (r) =>
              r.point != null && (
                <span
                  className={"dot mine" + (at === r ? " emphasis" : "")}
                  key={r.p}
                  style={{ left: x(r.p) + "%", top: y(r.point) + "%" }}
                />
              ),
          )}
        {cpu && !!at.p && sf(at) != null && (
          <span
            className="dot cpu emphasis"
            style={{ left: x(at.p) + "%", top: y(sf(at)!) + "%" }}
          />
        )}
        {marks &&
          rows.map(
            (r) =>
              (r.critical || r.grade !== "ok") && (
                <button
                  key={r.p}
                  aria-label={"Отметка " + r.mark}
                  title={`${r.mark} · ${fieldText[r.grade!]}${r.critical ? " · Критическая позиция" : ""}`}
                  className={"event" + (row === r ? " here" : "")}
                  style={{ left: x(r.p) + "%" }}
                  onMouseMove={(e) => {
                    e.stopPropagation();
                    hover(r.p);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    seek(r.p);
                  }}
                >
                  {r.critical && icon("Star", 13)}
                  {r.grade !== "ok" && <Glyph g={r.grade} />}
                </button>
              ),
          )}
        {!!at.p && (
          <b
            className={
              "xlabel " +
              (at.p === 1 ? "atfirst" : at.p === end ? "atlast" : "")
            }
            style={{ left: x(at.p) + "%" }}
          >
            {at.mark}
          </b>
        )}
      </div>
    </div>
  );
}
interface ReportProps extends Common {
  view: View;
  state: ComparisonState;
  index: number;
  path: string[];
  preview: (moves: string[]) => void;
}
export function Comparison(props: ReportProps) {
  const { view, state, model, row, seek, change, preview } = props;
  const [hover, point] = useState<number | null>(null),
    [visible, set] = useState([true, true, true]);
  const { scores, name } = state;
  const expanded = view === "expanded",
    lines = view === "lines",
    at = model.rows[hover ?? row.p];
  const toggle = (i: number) => set(visible.map((v, n) => (n === i ? !v : v)));
  const { differences } = agreement(model, scores);
  const next = differences.find((r) => r.p > row.p) ?? differences[0];
  const ev = scores[row.node.id],
    pv = variation(row.move.fen, ev?.evaluation.pv.slice(0, 6) ?? []);
  return (
    <section className={"paper analysisbox" + (lines ? " checks" : "")}>
      <div className="charthead">
        <div className="tabbar result-tabs">
          <button aria-pressed={!lines} onClick={() => change("chart")}>
            {icon("LineGraph", 18)} Оценки
          </button>
          <button
            aria-pressed={lines}
            disabled={!model.count}
            onClick={() => change("lines")}
          >
            {icon("StudyBoard", 17)} Варианты <b>{model.count}</b>
          </button>
        </div>
        {lines ? (
          <>
            <select
              aria-label="Критическая позиция"
              value={row.p}
              onChange={(e) => seek(+e.target.value)}
            >
              {(!row.critical || !row.lines.length) && (
                <option value={row.p}>{row.mark}</option>
              )}
              {model.critical
                .filter((r) => r.lines.length)
                .map((r) => (
                  <option key={r.p} value={r.p}>
                    После {r.mark}
                  </option>
                ))}
            </select>
            <h3>
              {icon("Cpu", 18)} {name}
            </h3>
          </>
        ) : (
          <>
            <div className="legend">
              <button
                className="mine"
                aria-pressed={visible[0]}
                onClick={() => toggle(0)}
              >
                <span className="stroke" />
                Моя оценка <b>{fig(at.point)}</b>
              </button>
              <button
                className="cpu"
                aria-pressed={visible[1]}
                onClick={() => toggle(1)}
              >
                <span className="stroke" />
                {name} <b>{estimate(scores[at.node.id]?.evaluation)}</b>
              </button>
              <button aria-pressed={visible[2]} onClick={() => toggle(2)}>
                {icon("Star", 14)} Отметки
              </button>
            </div>
            <button
              className="square"
              title={expanded ? "Свернуть график" : "Развернуть график"}
              onClick={() => change(expanded ? "chart" : "expanded")}
            >
              {icon(expanded ? "X" : "Expand", 18)}
            </button>
          </>
        )}
      </div>
      {lines ? (
        <BranchReport {...props} />
      ) : (
        <>
          <Plot {...{ model, row, at, visible, scores, seek }} hover={point} />
          <div className="details">
            {expanded && (
              <Mini
                fen={row.move.fen}
                flip={model.game.own_color === "black"}
              />
            )}
            <div className="selected">
              <div className="line">
                <h3>
                  {row.critical && icon("Star", 16)} {row.mark}
                </h3>
                {expanded && (
                  <button className="link" onClick={() => change("chart")}>
                    К доске {icon("GreaterThan", 12)}
                  </button>
                )}
              </div>
              <div className="score-row">
                <span className="mine">Моя оценка</span>
                <b>{fig(row.point)}</b>
                {row.grade && (
                  <span>
                    <Glyph g={row.grade} /> {fieldText[row.grade]}
                  </span>
                )}
              </div>
              <div className="score-row">
                <span className="cpu">{name}</span>
                <b>{estimate(ev?.evaluation)}</b>
                {ev?.grade && (
                  <span>
                    <Glyph g={ev.grade} /> {fieldText[ev.grade]}
                  </span>
                )}
              </div>
            </div>
            <div className="pv">
              <div className="line">
                <h3>
                  {ev?.evaluation.terminal_outcome
                    ? "Конец партии"
                    : "Линия Stockfish"}
                </h3>
                {next && next !== row && (
                  <button className="link" onClick={() => seek(next.p)}>
                    Следующее расхождение {icon("JumpNext", 16)}
                  </button>
                )}
              </div>
              {!!pv.uci.length && (
                <button className="pgn link" onClick={() => preview(pv.uci)}>
                  {formatSan(pv.san, row.move.absolute_ply)}
                </button>
              )}
              {row.comment && <p>{row.comment}</p>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
function BranchReport({
  row,
  index,
  state,
  inspect,
  preview,
  path,
}: ReportProps) {
  const { scores } = state,
    lines = row.critical ? row.lines : [],
    line = lines[index] ?? lines[0];
  if (!line)
    return <div className="empty">После {row.mark} нет записанных ветвей</div>;
  const start = row.move.absolute_ply,
    uci = line.nodes.map((n) => n.uci!);
  const out = scores[line.id]?.evaluation;
  const steps = line.nodes.map((node, i) => {
    const before = i ? line.nodes[i - 1] : row.node,
      ev = scores[before.id]?.evaluation;
    const pv = variation(before.fen, ev?.pv.slice(0, 6) ?? []);
    return { node, actual: scores[node.id], best: pv.san[0], pv, i };
  });
  const mistake = steps.find(
    (s) =>
      s.i % 2 &&
      s.actual?.grade &&
      s.actual.grade !== "ok" &&
      s.best &&
      s.best !== s.node.san,
  );
  const reply = mistake ?? steps[0];
  return (
    <div className="reviewlines">
      <div className="which">
        <div>
          <span>Ветвь</span>
          <span>Моя оценка</span>
          <span>Stockfish</span>
        </div>
        {lines.map((l, i) => (
          <button
            key={l.id}
            className={line === l ? "here" : ""}
            onClick={() => inspect(i)}
          >
            <span>
              <b>{letter(i)}</b>
              {l.text}
            </span>
            <strong className="mine">{fig(l.guess)}</strong>
            <strong className="cpu">
              {estimate(scores[l.id]?.evaluation)}
            </strong>
          </button>
        ))}
        {out?.cp != null && evalCp(out) != null && (
          <div className="delta">
            Отклонение прогноза{" "}
            <b>{fig(Math.abs(out.cp - line.guess)).replace("+", "")}</b>
          </div>
        )}
      </div>
      <div className="steps">
        <div>
          <span>Ход</span>
          <span>Оценка</span>
          <span>Лучший ход</span>
        </div>
        {steps.map(({ i, node, actual, best }) => {
          const sub = uci.slice(0, i + 1);
          return (
            <button
              key={node.id}
              className={path.join(" ") === sub.join(" ") ? "here" : ""}
              onClick={() => preview(sub)}
            >
              <span>
                {formatSan([node.san!], start + i)}{" "}
                {actual?.grade !== "ok" && <Glyph g={actual?.grade} />}
              </span>
              <b>{estimate(actual?.evaluation)}</b>
              <span>
                {best ?? "—"} {best === node.san && icon("Checkmark", 12)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="reply">
        <h3>
          {mistake ? (
            <>
              <Glyph g={mistake.actual.grade} /> Пропущенная защита
            </>
          ) : (
            "Линия Stockfish"
          )}
        </h3>
        {mistake && (
          <p>
            Вместо {formatSan([mistake.node.san!], start + mistake.i)} —{" "}
            {mistake.best}.
          </p>
        )}
        {!!reply.pv.uci.length && (
          <button
            className="link pgn"
            onClick={() => preview([...uci.slice(0, reply.i), ...reply.pv.uci])}
          >
            {formatSan(
              [
                ...line.nodes.slice(0, reply.i).map((n) => n.san!),
                ...reply.pv.san,
              ],
              start,
            )}
          </button>
        )}
      </div>
    </div>
  );
}
export function Card({
  model,
  row,
  seek,
  inspect,
  links,
  scores,
  exit,
  tag,
  change,
  write,
  flush,
  status,
}: Common & {
  links: Record<string, string[]>;
  scores: Scores;
  exit: () => void;
  tag: () => void;
  write: (value: string) => void;
  flush: () => Promise<unknown>;
  status: ReactNode;
}) {
  const { game } = model,
    opening = game.replay.opening;
  const { matched, compared, differences } = agreement(model, scores);
  return (
    <main className="detail">
      <div className="line">
        <button className="back" onClick={exit}>
          {icon("LessThan", 14)} Разобранные партии
        </button>
        <button className="link" onClick={() => change("chart")}>
          Открыть разбор {icon("ExternalArrow", 16)}
        </button>
      </div>
      <div className="paper card">
        <header className="cardtitle">
          <div>
            <div className="meta">
              {icon("Clock", 18)} {control(game)} · {game.speed} &nbsp; / &nbsp;{" "}
              {game.started_at_ms
                ? new Date(game.started_at_ms).toLocaleDateString("ru-RU", {
                    dateStyle: "long",
                  })
                : "—"}{" "}
              &nbsp; / &nbsp;{" "}
              {opening && `${opening.eco} · ${openingName(opening.name)}`}
            </div>
            <h1>
              {game.white.name} — {game.black.name} <b>{result(game.result)}</b>
            </h1>
          </div>
          <Tags values={model.tags} scope="партии" edit={tag} />
        </header>
        {status}
        <div className="cardlayout">
          <aside>
            <Mini fen={row.move.fen} flip={game.own_color === "black"} />
            <div className="line">
              <strong>{row.mark}</strong>
              <button className="link" onClick={() => change("expanded")}>
                {icon("LineGraph", 19)} Сравнить оценки
              </button>
            </div>
          </aside>
          <section>
            <div className="numbers">
              {[
                [compared ? `${matched} / ${compared}` : "—", "Совпадения"],
                [compared ? differences.length : "—", "Расхождения"],
                [model.count, "Варианты"],
                [Object.values(links).flat().length, "В знаниях"],
              ].map(([n, s]) => (
                <div key={s}>
                  <strong>{n}</strong>
                  {s}
                </div>
              ))}
            </div>
            <h3>{icon("Star")} Критические позиции</h3>
            <div className="moments">
              <div className="momenthead">
                <span>Ход</span>
                <span>Я</span>
                <span>Stockfish</span>
                <span>Позиция</span>
              </div>
              {model.critical.map((r) => (
                <button
                  key={r.p}
                  className={r === row ? "here" : ""}
                  onClick={() => seek(r.p)}
                >
                  <b>{r.mark}</b>
                  <span>
                    <Glyph g={r.grade} />
                  </span>
                  <span>
                    <Glyph g={scores[r.node.id]?.grade} />
                  </span>
                  <span>{r.tags[0] || r.comment || "—"}</span>
                  <span>{links[r.node.id]?.length && icon("Book", 15)}</span>
                </button>
              ))}
            </div>
            <div className="mycomment">
              <div className="line">
                <h3>{row.mark} · Моя заметка</h3>
                <button className="link" onClick={() => change("chart")}>
                  К позиции {icon("GreaterThan", 12)}
                </button>
              </div>
              <p>{row.comment || "—"}</p>
              {row.critical &&
                row.lines.map((l, i) => (
                  <button key={l.id} className="pgn" onClick={() => inspect(i)}>
                    {l.text} <b>{fig(l.guess)}</b>
                  </button>
                ))}
              <Tags values={row.tags} />
            </div>
            <label className="conclusion">
              Вывод по партии
              <textarea
                maxLength={16000}
                defaultValue={model.conclusion}
                onBlur={() => void flush()}
                onChange={(e) => write(e.target.value)}
              />
            </label>
          </section>
        </div>
      </div>
    </main>
  );
}
