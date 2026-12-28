import { useEffect, useMemo, useRef, useState } from "react";
import type { SquareName } from "chessops/types";
import { ChessBoard } from "../chess/ChessBoard";
import { uciInput } from "../chess/boardInput";
import { errorMessage } from "../api";
import {
  cancel,
  change,
  hint,
  start,
  submit,
  type Exercise,
  type Input,
  type Mode,
  type Outcome,
  type Prompt,
  type Report,
} from "./api";
import {
  boardFor,
  clock,
  modes,
  outcomes,
  reasons,
  stamp,
  verdicts,
} from "./presentation";

interface Props {
  active: boolean;
  exercise: Exercise;
  index: number;
  total: number;
  limit: number;
  setLimit: (seconds: number) => void;
  onChangeMode: (mode: Mode) => void;
  onSource: () => void;
  onNext: () => void;
  onClose: () => void;
  onEngine: () => void;
}

export function Solver(props: Props) {
  const [prompt, setPrompt] = useState<Prompt>();
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    void start(props.exercise)
      .then((p) => {
        if (!disposed) setPrompt(p);
      })
      .catch((e) => {
        if (!disposed) setError(errorMessage(e));
      });
    return () => {
      disposed = true;
    };
  }, [props.exercise]);
  if (!prompt)
    return (
      <div className="practice-empty">
        <span role={error ? "alert" : "status"}>
          {error || "Загрузка позиции…"}
        </span>
        <button onClick={props.onClose}>К тренировкам</button>
        {props.index + 1 < props.total && (
          <button onClick={props.onNext}>Пропустить</button>
        )}
      </div>
    );
  return <AttemptView {...props} key={prompt.attempt_id} prompt={prompt} />;
}

function useElapsed(running: boolean) {
  const elapsed = useRef(0);
  const since = useRef<number | null>(null);
  const [ms, setMs] = useState(0);
  const read = () =>
    Math.floor(
      elapsed.current +
        (since.current === null ? 0 : performance.now() - since.current),
    );
  useEffect(() => {
    if (!running) return;
    since.current = document.hidden ? null : performance.now();
    const tick = () => {
      const now = performance.now();
      if (since.current != null) elapsed.current += now - since.current;
      since.current = document.hidden ? null : now;
      setMs(Math.floor(elapsed.current));
    };
    const timer = setInterval(tick, 200);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      tick();
      since.current = null;
    };
  }, [running]);
  return { ms, read };
}

const emptyLine = (): Input => ({ moves: "", prediction: null });
function AttemptView({
  active,
  exercise,
  prompt,
  index,
  total,
  limit,
  setLimit,
  onChangeMode,
  onSource,
  onNext,
  onClose,
  onEngine,
}: Props & { prompt: Prompt }) {
  const { source, mode } = exercise;
  const [lines, setLines] = useState<Input[]>([emptyLine()]);
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(prompt.saved);
  const [square, setSquare] = useState("");
  const [blind, setBlind] = useState(false);
  const [replay, setReplay] = useState<string[]>([]);
  const [revision, redraw] = useState(0);
  const session = useMemo(() => boardFor(prompt, replay), [prompt, replay]);
  const { ms: elapsed, read: elapsedNow } = useElapsed(
    active && !report && busy !== "check" && busy !== "hint",
  );
  const expired = limit > 0 && elapsed >= limit * 1000;
  const calculation = mode !== "move";
  const locked = !!busy || !!report;
  const search = useRef(false);
  useEffect(
    () => () => {
      if (search.current) void cancel(prompt.attempt_id);
    },
    [prompt.attempt_id],
  );
  function update(i: number, patch: Partial<Input>) {
    setLines((old) =>
      old.map((line, j) => (i === j ? { ...line, ...patch } : line)),
    );
  }
  async function run(task: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(task);
    setError("");
    search.current = task === "check" || task === "hint";
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      search.current = false;
      setBusy("");
    }
  }
  function check(move?: string, reveal = false) {
    if (locked || !active) return;
    void run("check", async () => {
      const result = await submit({
        ...exercise,
        attempt_id: prompt.attempt_id,
        elapsed_ms: elapsedNow(),
        limit_seconds: limit,
        assisted: !!square,
        blind,
        reveal,
        lines: reveal ? [] : move ? [{ moves: move, prediction: null }] : lines,
      });
      setReport(result);
      if (result.lines[0]) showLine(result.lines[0].steps.map((s) => s.san));
      else if (result.best.length) showLine(result.best.slice(0, 1));
    });
  }
  function showLine(moves: string[]) {
    setReplay(moves);
    redraw((n) => n + 1);
  }
  function seek(ply: number) {
    session.seek(ply);
    redraw((n) => n + 1);
  }
  const side = prompt.side === "white" ? "Ход белых" : "Ход чёрных";
  return (
    <div className="practice-solve">
      <div className="practice-board">
        <div className={!report && blind ? "practice-blind" : ""}>
          <ChessBoard
            session={session}
            revision={revision}
            onChange={() => redraw((n) => n + 1)}
            readOnly={calculation || locked || !active || expired}
            autoShapes={
              square && !report
                ? [{ orig: square as SquareName, brush: "green" }]
                : undefined
            }
            onMove={(from, to, promotion) =>
              check(uciInput(session, from, to, promotion))
            }
          />
        </div>
        <div className="practice-controls">
          <button
            onClick={() => {
              session.flip();
              redraw((n) => n + 1);
            }}
          >
            Перевернуть
          </button>
          {!report && calculation && (
            <button
              aria-pressed={blind}
              disabled={locked}
              onClick={() => setBlind(!blind)}
            >
              {blind ? "Показать фигуры" : "Скрыть фигуры"}
            </button>
          )}
          {report && (
            <>
              <button
                disabled={!session.cursor}
                aria-label="В начало"
                onClick={() => seek(0)}
              >
                ⏮
              </button>
              <button
                disabled={!session.cursor}
                aria-label="Назад"
                onClick={() => seek(session.cursor - 1)}
              >
                ‹
              </button>
              <span>
                {session.cursor} / {session.total}
              </span>
              <button
                disabled={session.cursor === session.total}
                aria-label="Вперёд"
                onClick={() => seek(session.cursor + 1)}
              >
                ›
              </button>
              <button
                disabled={session.cursor === session.total}
                aria-label="В конец"
                onClick={() => seek(session.total)}
              >
                ⏭
              </button>
            </>
          )}
        </div>
      </div>
      <section className="practice-panel">
        <header>
          <button onClick={onClose}>‹ К тренировкам</button>
          <span>
            {index + 1} / {total}
          </span>
        </header>
        <div className="practice-scroll">
          <div className="practice-line">
            <h2>{report ? modes[mode] : side}</h2>
            <strong className={expired && !report ? "practice-bad" : ""}>
              {clock(
                report
                  ? report.elapsed_ms / 1000
                  : limit
                    ? Math.max(0, limit - Math.floor(elapsed / 1000))
                    : elapsed / 1000,
              )}
            </strong>
          </div>
          {!report && (
            <>
              {mode === "refutation" ? (
                <h3>Опровергните {prompt.challenge}</h3>
              ) : (
                <div className="practice-mode">
                  {(["move", "calculation"] as const).map((m) => (
                    <button
                      key={m}
                      aria-pressed={m === mode}
                      disabled={locked || !!square || expired}
                      onClick={() => {
                        if (m !== mode) onChangeMode(m);
                      }}
                    >
                      {modes[m]}
                    </button>
                  ))}
                </div>
              )}
              <div className="practice-line">
                <select
                  aria-label="Лимит времени"
                  value={limit}
                  disabled={locked || expired}
                  onChange={(e) => setLimit(Number(e.target.value))}
                >
                  <option value={0}>Без лимита</option>
                  {[30, 60, 120, 180, 300, 600].map((s) => (
                    <option key={s} value={s}>
                      {clock(s)}
                    </option>
                  ))}
                </select>
                {prompt.clock != null && (
                  <span>В партии: {clock(prompt.clock)}</span>
                )}
              </div>
              {expired && <strong className="practice-bad">Время вышло</strong>}
              {calculation && (
                <form
                  id="practice-answer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    check();
                  }}
                >
                  <fieldset disabled={locked || expired}>
                    {lines.map((line, i) => (
                      <div className="practice-input" key={i}>
                        <div className="practice-line">
                          <strong>
                            {i ? `Кандидат ${i + 1}` : "Основной вариант"}
                          </strong>
                          {i > 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setLines([
                                    line,
                                    ...lines.filter((_, j) => j !== i),
                                  ])
                                }
                              >
                                Выбрать
                              </button>
                              <button
                                type="button"
                                aria-label="Удалить вариант"
                                onClick={() =>
                                  setLines(lines.filter((_, j) => j !== i))
                                }
                              >
                                ×
                              </button>
                            </>
                          )}
                        </div>
                        <input
                          aria-label={`Вариант ${i + 1}`}
                          value={line.moves}
                          spellCheck={false}
                          autoComplete="off"
                          maxLength={512}
                          placeholder={
                            mode === "refutation"
                              ? "Ответ и продолжение (SAN / UCI)"
                              : "Ход, ответ и продолжение (SAN / UCI)"
                          }
                          onChange={(e) => update(i, { moves: e.target.value })}
                        />
                        <select
                          aria-label={`Итог ${i + 1}`}
                          value={line.prediction ?? ""}
                          onChange={(e) =>
                            update(i, {
                              prediction: (e.target.value as Outcome) || null,
                            })
                          }
                        >
                          <option value="">Оценка позиции в конце</option>
                          {Object.entries(outcomes).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                    {lines.length < 3 && (
                      <button
                        type="button"
                        className="practice-text"
                        onClick={() => setLines([...lines, emptyLine()])}
                      >
                        + Кандидат
                      </button>
                    )}
                  </fieldset>
                </form>
              )}
              {square && <strong>Подсказка: {square}</strong>}
              {busy === "check" || busy === "hint" ? (
                <div className="practice-line">
                  <span role="status">Проверка…</span>
                  <button onClick={() => void cancel(prompt.attempt_id)}>
                    Отменить
                  </button>
                </div>
              ) : (
                <div className="practice-line">
                  {prompt.engine && !square && !expired && (
                    <button
                      disabled={locked}
                      onClick={() =>
                        void run("hint", async () =>
                          setSquare(await hint(exercise, prompt.attempt_id)),
                        )
                      }
                    >
                      Подсказка
                    </button>
                  )}
                  <button
                    disabled={locked}
                    onClick={() => check(undefined, true)}
                  >
                    {expired ? "Завершить попытку" : "Показать ответ"}
                  </button>
                </div>
              )}
            </>
          )}
          {report && (
            <>
              <Results report={report} onReplay={showLine} />
              {prompt.personal && (
                <label>
                  Причина в партии
                  <select
                    disabled={!!busy}
                    value={report.cause}
                    onChange={(e) => {
                      const cause = e.target.value;
                      void run("cause", async () => {
                        await change(source, { type: "cause", cause });
                        setReport({ ...report, cause });
                      });
                    }}
                  >
                    <option value="">Не отмечена</option>
                    {Object.entries(reasons).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {saved && (
                <div>
                  Повторение:{" "}
                  {report.due_ms <= Date.now()
                    ? "Сейчас"
                    : stamp(report.due_ms)}
                </div>
              )}
              <button className="practice-text" onClick={onSource}>
                {source.type === "game" ? "В разбор партии" : "К источнику"}
              </button>
            </>
          )}
          {(!prompt.engine || report?.engine_error) && (
            <button className="practice-text" onClick={onEngine}>
              Настроить Stockfish
            </button>
          )}
        </div>
        {error && (
          <div role="alert" className="practice-bad practice-alert">
            {error}
          </div>
        )}
        {!report && calculation && (
          <button
            className="primary practice-check"
            form="practice-answer"
            type="submit"
            disabled={locked || !lines[0].moves.trim()}
          >
            Проверить расчёт
          </button>
        )}
        <footer>
          <button
            aria-pressed={saved}
            disabled={!!busy}
            onClick={() =>
              void run("save", async () => {
                await change(source, { type: "save", mode, saved: !saved });
                setSaved(!saved);
              })
            }
          >
            {saved ? "Убрать из повторения" : "В повторение"}
          </button>
          <button
            className={report ? "primary" : ""}
            disabled={!!busy}
            onClick={onNext}
          >
            {report
              ? index + 1 === total
                ? "Завершить"
                : "Далее"
              : "Пропустить"}
          </button>
        </footer>
      </section>
    </div>
  );
}

export function Results({
  report,
  onReplay,
}: {
  report: Report;
  onReplay?: (moves: string[]) => void;
}) {
  function moves(list: string[], prefix: string[] = []) {
    return (
      <span className="practice-moves">
        {list.map((san, i) =>
          onReplay ? (
            <button
              key={i}
              onClick={() => onReplay([...prefix, ...list.slice(0, i + 1)])}
            >
              {san}
            </button>
          ) : (
            <span key={i}>{san} </span>
          ),
        )}
      </span>
    );
  }
  return (
    <div className="practice-results">
      <strong className={`practice-verdict ${report.verdict}`}>
        {verdicts[report.verdict]}
      </strong>
      {report.blind && <span>Без фигур</span>}
      {report.challenge && <span>Опровержение {report.challenge}</span>}
      {report.played && (
        <div>
          В партии: {moves([report.played])}
          {report.played_loss != null && report.played_loss > 0 && (
            <> · −{report.played_loss.toFixed(1)} п.п.</>
          )}
          {report.played_loss != null &&
            report.played_loss > 2 &&
            report.played_reply.length > 0 &&
            report.lines[0]?.steps[0]?.san !== report.played && (
              <div>
                После {report.played}:{" "}
                {moves(report.played_reply, [report.played])}
              </div>
            )}
        </div>
      )}
      {report.lines.map(({ steps, evaluation, prediction, outcome }, i) => {
        const line = steps.map((s) => s.san);
        return (
          <div className="practice-variation" key={i}>
            <strong>{i ? `Кандидат ${i + 1}` : "Мой вариант"}</strong>
            <div className="practice-moves">
              {steps.map((s, j) => (
                <button
                  key={j}
                  disabled={!onReplay}
                  className={
                    s.correct == null
                      ? ""
                      : s.correct
                        ? "practice-good"
                        : "practice-bad"
                  }
                  onClick={() => onReplay?.(line.slice(0, j + 1))}
                >
                  {s.san} {s.correct == null ? "·" : s.correct ? "✓" : "×"}
                </button>
              ))}
            </div>
            {steps.map(
              (s, j) =>
                s.correct !== true && (
                  <div key={j}>
                    {j % 2 ? "Ответ" : "Ход"} {s.san}:{" "}
                    {s.loss != null
                      ? `−${s.loss.toFixed(1)} п.п.`
                      : s.correct === false
                        ? "Ошибка"
                        : "Без оценки"}
                    {s.best && s.best !== s.san && (
                      <> · Лучше {moves([s.best], line.slice(0, j))}</>
                    )}
                    {s.reply.length > 0 && (
                      <div>
                        После {s.san}: {moves(s.reply, line.slice(0, j + 1))}
                      </div>
                    )}
                  </div>
                ),
            )}
            {prediction && (
              <div
                className={
                  outcome && outcome !== prediction ? "practice-bad" : ""
                }
              >
                Прогноз: {outcomes[prediction]}
              </div>
            )}
            {outcome && (
              <div>
                Итог: {outcomes[outcome]} · {evaluation}
              </div>
            )}
          </div>
        );
      })}
      {!!report.best.length && <div>Stockfish: {moves(report.best)}</div>}
      {!!report.reference.length && (
        <div>В документе: {report.reference.join(", ")}</div>
      )}
      {report.engine_error && (
        <span className="practice-bad">{report.engine_error}</span>
      )}
      {!onReplay && report.cause && (
        <div>Моя отметка: {reasons[report.cause]}</div>
      )}
    </div>
  );
}
