import { useEffect, useReducer, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { errorMessage } from "../api";
import {
  change,
  overview,
  type Exercise,
  type Filter,
  type Mode,
  type Overview,
  type Source,
  type Target,
  type Example,
} from "./api";
import {
  control,
  modes,
  phases,
  reasons,
  stamp,
  verdicts,
  clock,
} from "./presentation";
import { Solver, Results } from "./Solver";
import "./practice.css";

const tabs = {
  games: "Из партий",
  saved: "Повторение",
  weak: "Слабые места",
  history: "История",
};
const groups: Record<string, string> = {
  ...phases,
  opportunities: "Упущенные возможности",
  conversion: "Реализация перевеса",
  defense: "Защита",
  after_error: "Следующее решение после ошибки",
  low_clock: "На часах ≤ 10 с",
  fast: "Ход ≤ 3 с при запасе ≥ 1 мин",
  repeated: "Повторные ошибки в одной позиции",
};
function label(key: string) {
  if (key.startsWith("cause:")) return reasons[key.slice(6)];
  if (key.startsWith("control:")) return `Контроль ${control(key.slice(8))}`;
  return groups[key] ?? key;
}
interface Props {
  active: boolean;
  target?: Target;
  onSource: (s: Source) => void;
  onEngine: () => void;
  onGames: () => void;
  onKnowledge: () => void;
}
export function Practice({
  active,
  target,
  onSource,
  onEngine,
  onGames,
  onKnowledge,
}: Props) {
  const [tab, setTab] = useState<keyof typeof tabs>("games");
  const [mode, setMode] = useState<Mode>("move");
  const [filter, setFilter] = useState<Filter>({ limit: 50 });
  const [data, setData] = useState<Overview>();
  const [queue, setQueue] = useState<Exercise[]>([]);
  const [index, setIndex] = useState(0);
  const [group, setGroup] = useState("");
  const [limit, setLimit] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [generation, refresh] = useReducer((x) => x + 1, 0);
  function begin(exercises: Exercise[]) {
    setIndex(0);
    setQueue(exercises);
    setError("");
  }
  useEffect(() => {
    if (!target) return;
    const first = target.exercises[0]?.source;
    const account =
      first?.type === "game" ? first.account_id : first?.review?.account_id;
    if (account) setFilter((old) => ({ ...old, account_id: account }));
    begin(target.exercises);
  }, [target]);
  useEffect(() => {
    if (!active || queue.length || !isTauri()) return;
    let disposed = false;
    setLoading(true);
    void overview(filter)
      .then((value) => {
        if (!disposed) {
          setData(value);
          setError("");
        }
      })
      .catch((e) => {
        if (!disposed) setError(errorMessage(e));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [filter, active, queue, generation]);
  useEffect(() => {
    if (!active || queue.length || !isTauri()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const stop = listen("statistics-updated", () => {
      if (disposed || timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        refresh();
      }, 2500);
    });
    const tick = setInterval(refresh, 60_000);
    return () => {
      disposed = true;
      clearTimeout(timer);
      clearInterval(tick);
      void stop.then((fn) => fn());
    };
  }, [active, queue.length]);
  const current = queue[index];
  if (current)
    return (
      <main className="practice" hidden={!active}>
        <Solver
          key={`${index}:${current.mode}:${JSON.stringify(current.source)}`}
          active={active}
          exercise={current}
          index={index}
          total={queue.length}
          limit={limit}
          setLimit={setLimit}
          onChangeMode={(value) => {
            setMode(value);
            setQueue((old) =>
              old.map((e, i) => (i === index ? { ...e, mode: value } : e)),
            );
          }}
          onNext={() => {
            if (index + 1 < queue.length) setIndex(index + 1);
            else begin([]);
          }}
          onClose={() => begin([])}
          onSource={() => onSource(current.source)}
          onEngine={onEngine}
        />
      </main>
    );
  if (!active) return null;
  const due =
    data?.items.filter((i) => i.available && i.due_ms <= Date.now()) ?? [];
  const list = data?.suggestions ?? [];
  function play(examples: Example[], at = 0) {
    begin(examples.slice(at).map(({ source }) => ({ source, mode })));
  }
  const examples = (rows: Example[], details: boolean) => (
    <table>
      <thead>
        <tr>
          <th>Партия</th>
          <th>Контроль</th>
          <th>Ход</th>
          <th>Фаза</th>
          {details && (
            <>
              <th>На часах</th>
              <th>Затрачено</th>
              <th>Потеря, п.п.</th>
            </>
          )}
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((e, i) => (
          <tr key={i}>
            <td>
              <button
                className="practice-text"
                onClick={() => onSource(e.source)}
              >
                {e.title}
              </button>
            </td>
            <td>{control(e.control)}</td>
            <td>{e.number}</td>
            <td>{phases[e.phase] ?? e.phase}</td>
            {details && (
              <>
                <td>{e.clock == null ? "—" : clock(e.clock)}</td>
                <td>{e.spent == null ? "—" : `${e.spent.toFixed(1)} с`}</td>
                <td>{e.loss?.toFixed(1) ?? "—"}</td>
              </>
            )}
            <td>
              <button className="practice-text" onClick={() => play(rows, i)}>
                Решить
              </button>
              {details && e.refutable && (
                <button
                  className="practice-text"
                  onClick={() =>
                    begin([{ source: e.source, mode: "refutation" }])
                  }
                >
                  Опровергнуть
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const selected = data?.groups[group];
  return (
    <main className="practice practice-library">
      <header>
        <h1>Тренировки</h1>
        {data && data.accounts.length > 1 && (
          <select
            aria-label="Аккаунт тренировки"
            value={data.account_id ?? ""}
            onChange={(e) => {
              setData(undefined);
              setGroup("");
              setFilter({ ...filter, account_id: e.target.value });
            }}
          >
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.username}
              </option>
            ))}
          </select>
        )}
        {(tab === "games" || tab === "weak") && (
          <>
            <select
              aria-label="Контроль тренировки"
              value={filter.speed ?? ""}
              onChange={(e) => {
                setGroup("");
                setFilter({ ...filter, speed: e.target.value || undefined });
              }}
            >
              <option value="">Все контроли</option>
              <option value="ultraBullet">UltraBullet</option>
              {["Bullet", "Blitz", "Rapid", "Classical", "Correspondence"].map(
                (v) => (
                  <option key={v} value={v.toLowerCase()}>
                    {v}
                  </option>
                ),
              )}
            </select>
            <select
              aria-label="Последние партии"
              value={filter.limit}
              onChange={(e) => {
                setGroup("");
                setFilter({ ...filter, limit: Number(e.target.value) });
              }}
            >
              {[25, 50, 100, 250, 500].map((n) => (
                <option value={n} key={n}>
                  {n} партий
                </option>
              ))}
            </select>
          </>
        )}
        <button onClick={refresh} disabled={loading}>
          {loading ? "Загрузка…" : "Обновить"}
        </button>
      </header>
      <div className="practice-tabs">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((k) => (
          <button
            key={k}
            aria-pressed={k === tab}
            onClick={() => {
              setTab(k);
              setGroup("");
            }}
          >
            {tabs[k]}
            {k === "saved" && due.length > 0 ? ` · ${due.length}` : ""}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {!isTauri() && (
        <div className="practice-empty">
          Тренировки доступны в приложении ChessPush
        </div>
      )}
      {data && (
        <section className="practice-list">
          {(tab === "games" || tab === "weak") && (
            <header>
              <span>
                Проанализировано партий: {data.analysed} / {data.games}
              </span>
              {!data.engine && (
                <button onClick={onEngine} className="practice-text">
                  Настроить Stockfish
                </button>
              )}
              <div className="practice-mode">
                {(["move", "calculation"] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={m === mode}
                    onClick={() => setMode(m)}
                  >
                    {modes[m]}
                  </button>
                ))}
              </div>
              {tab === "games" && list.length > 0 && (
                <button className="primary" onClick={() => play(list)}>
                  Начать · {list.length}
                </button>
              )}
            </header>
          )}
          {tab === "games" &&
            (list.length ? (
              examples(list, false)
            ) : (
              <div className="practice-empty">
                <strong>Нет отобранных позиций</strong>
                <button onClick={onGames}>Разбор партий</button>
                <button onClick={onKnowledge}>Открыть знания</button>
              </div>
            ))}
          {tab === "saved" && (
            <>
              <header>
                <span>Сохранено: {data.items.length}</span>
                <button
                  className="primary"
                  disabled={!due.length}
                  onClick={() =>
                    begin(due.map(({ mode, source }) => ({ mode, source })))
                  }
                >
                  Повторить · {due.length}
                </button>
              </header>
              {!data.items.length ? (
                <div className="practice-empty">Нет сохранённых упражнений</div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Источник</th>
                      <th>Режим</th>
                      <th>Попытки</th>
                      <th>Повторение</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item, i) => (
                      <tr key={i}>
                        <td>
                          <button
                            className="practice-text"
                            disabled={!item.available}
                            onClick={() => onSource(item.source)}
                          >
                            {item.title}
                          </button>
                        </td>
                        <td>{modes[item.mode]}</td>
                        <td>{item.attempts}</td>
                        <td>
                          {!item.available
                            ? "Источник изменён"
                            : item.due_ms <= Date.now()
                              ? "Сейчас"
                              : stamp(item.due_ms)}
                        </td>
                        <td>
                          <button
                            disabled={!item.available}
                            className="practice-text"
                            onClick={() =>
                              begin([{ source: item.source, mode: item.mode }])
                            }
                          >
                            Решить
                          </button>
                          <button
                            aria-label="Убрать из повторения"
                            onClick={() =>
                              void change(item.source, {
                                type: "save",
                                mode: item.mode,
                                saved: false,
                              })
                                .then(refresh)
                                .catch((err) => setError(errorMessage(err)))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
          {tab === "weak" && (
            <>
              <div className="practice-losses">
                Потери от 10 п.п. WDL: {data.missed} / {data.decisions}
              </div>
              {selected ? (
                <>
                  <header>
                    <button
                      className="practice-text"
                      onClick={() => setGroup("")}
                    >
                      ‹ Все показатели
                    </button>
                    <strong>
                      {label(group)} · {selected.missed}
                    </strong>
                    <button
                      className="primary"
                      onClick={() => play(selected.examples)}
                    >
                      Решить · {selected.examples.length}
                    </button>
                  </header>
                  {examples(selected.examples, true)}
                </>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Показатель</th>
                      <th>Случаи</th>
                      <th>Выборка</th>
                      <th>Доля</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(data.groups)
                      .sort((a, b) => b[1].missed - a[1].missed)
                      .map(([key, value]) => {
                        const countOnly =
                          key.startsWith("cause:") || key === "repeated";
                        return (
                          <tr key={key}>
                            <td>
                              <button
                                className="practice-text"
                                disabled={!value.examples.length}
                                onClick={() => setGroup(key)}
                              >
                                {key.startsWith("cause:")
                                  ? "Моя отметка · "
                                  : ""}
                                {label(key)}
                              </button>
                            </td>
                            <td>{value.missed}</td>
                            <td>{countOnly ? "—" : value.total}</td>
                            <td>
                              {countOnly
                                ? "—"
                                : `${((100 * value.missed) / value.total).toFixed(1)}%`}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}
              {!Object.keys(data.groups).length && (
                <div className="practice-empty">Нет проверенных решений</div>
              )}
            </>
          )}
          {tab === "history" &&
            (data.history.length ? (
              data.history.map(({ mode, source, report }, i) => (
                <details className="practice-log" key={i}>
                  <summary>
                    {stamp(report.answered_ms)} · {modes[mode]} ·{" "}
                    {verdicts[report.verdict]} ·{" "}
                    {clock(report.elapsed_ms / 1000)}
                  </summary>
                  <Results report={report} />
                  <button
                    className="practice-text"
                    onClick={() => onSource(source)}
                  >
                    К источнику
                  </button>
                  <button onClick={() => begin([{ source, mode }])}>
                    Решить заново
                  </button>
                </details>
              ))
            ) : (
              <div className="practice-empty">Нет попыток</div>
            ))}
        </section>
      )}
    </main>
  );
}
