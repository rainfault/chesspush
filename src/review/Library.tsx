import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { requestSync } from "../statistics/api";
import { errorMessage } from "../api";
import { listReviews, type ReviewPage, type ReviewRow } from "./api";
import { control, result } from "./model";
import { Mini, Tags, disc, icon } from "./Controls";
import {
  catalogue,
  defaults,
  matchOpenings,
  openingName,
  reviewFilter,
  storeFilters,
  type Filters,
  type Opening,
} from "./openings";

function Players({ game }: { game: ReviewRow }) {
  return (
    <div className="players">
      {(["white", "black"] as const).map((side) => (
        <div key={side}>
          {disc(side === "black")}
          {game.own_color === side ? <strong>{game[side]}</strong> : game[side]}
          <span>{game[`${side}_rating`]}</span>
        </div>
      ))}
    </div>
  );
}
const date = (ms: number | null, full = false) =>
  ms == null
    ? "—"
    : new Date(ms).toLocaleDateString("ru-RU", {
        day: "numeric",
        month: full ? "long" : "short",
        year: "numeric",
      });
const speedIcon = (s: string) =>
  icon(
    s === "rapid"
      ? "Rabbit"
      : s === "blitz"
        ? "FlameBlitz"
        : s === "bullet"
          ? "Bullet"
          : "Turtle",
    17,
  );
const name = (r: ReviewRow) => (
  <div className="opname" title={r.opening ?? ""}>
    <span className="eco">{r.eco}</span>
    {r.opening ? openingName(r.opening) : "—"}
  </div>
);
const speeds = {
  ultraBullet: "UltraBullet",
  bullet: "Bullet",
  blitz: "Blitz",
  rapid: "Rapid",
  classical: "Classical",
  correspondence: "Переписка",
};
export function Library({
  active,
  f,
  change,
  offset,
  turn,
  open,
  connect,
  connected,
  busy,
}: {
  active: boolean;
  f: Filters;
  change: (f: Filters) => void;
  offset: number;
  turn: (n: number) => void;
  open: (r: ReviewRow) => void;
  connect: () => void;
  connected: boolean;
  busy: boolean;
}) {
  const [data, setData] = useState<ReturnType<typeof catalogue>>([]),
    [page, setPage] = useState<ReviewPage>();
  const [generation, refresh] = useState(0),
    [loading, load] = useState(true),
    [problem, error] = useState(""),
    [saved, save] = useState(true);
  const [popup, show] = useState(""),
    [hover, highlight] = useState(0);
  const list = useRef<HTMLElement>(null),
    input = useRef<HTMLInputElement>(null),
    entries = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => matchOpenings(data, f.query), [data, f.query]);
  const options = matches.slice(0, 100),
    current = options[Math.min(hover, options.length - 1)];
  const limit = f.tab === 2 ? 10 : 25,
    total = page?.total ?? 0;
  const update = (patch: Partial<Filters>) => change({ ...f, ...patch });
  const reset = () => {
    change({ ...defaults, account: f.account });
    show("");
  };
  const choose = (op: Opening) => {
    update({ opening: { eco: op.eco, name: op.name, pgn: op.pgn }, query: "" });
    show("");
    input.current?.blur();
  };
  useEffect(() => {
    save(storeFilters(f));
  }, [f]);
  useLayoutEffect(() => {
    list.current?.scrollTo(0, 0);
  }, [f, offset]);
  useEffect(() => {
    if (!active || !isTauri()) return;
    const ctrl = new AbortController();
    void fetch("/openings.json", { signal: ctrl.signal })
      .then((res) => res.json())
      .then((v) => setData(catalogue(v)))
      .catch((e) => {
        if (!ctrl.signal.aborted) error(errorMessage(e));
      });
    let timer: ReturnType<typeof setTimeout>;
    const changes = [
      "statistics-updated",
      "game-review-updated",
      "knowledge-updated",
    ].map((k) =>
      listen(k, () => {
        clearTimeout(timer);
        timer = setTimeout(() => refresh((v) => v + 1), 250);
      }),
    );
    return () => {
      ctrl.abort();
      clearTimeout(timer);
      changes.forEach((stop) => void stop.then((fn) => fn()));
    };
  }, [active]);
  useEffect(() => {
    if (!active || !isTauri() || (f.query && !data.length)) return;
    let alive = true;
    load(true);
    const timer = setTimeout(
      () => {
        void listReviews(reviewFilter(f, matches, offset, limit))
          .then((value) => {
            if (!alive) return;
            if (offset && offset >= value.total) {
              turn(0);
              return;
            }
            setPage(value);
            error("");
          })
          .catch((e) => {
            if (alive) error(errorMessage(e));
          })
          .finally(() => {
            if (alive) load(false);
          });
      },
      f.query ? 140 : 40,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active, f, offset, limit, matches, generation]);
  const rows = page?.rows ?? [];
  return (
    <main
      className="review-library"
      aria-label="Разбор партий"
      aria-busy={loading}
    >
      <div className="list-header">
        <h1>Разбор партий</h1>
        <div className="tabbar">
          {["Все партии", "В работе", "Разобраны"].map((label, i) => (
            <button
              key={i}
              aria-pressed={f.tab === i}
              onClick={() => update({ tab: i })}
            >
              {label}
              <b>{page?.counts[i] ?? 0}</b>
            </button>
          ))}
        </div>
        {saved && (
          <span className="autosave">
            {icon("Checkmark", 13)} Фильтры сохранены
          </span>
        )}
        {page && page.accounts.length > 1 && (
          <select
            className="account"
            aria-label="Аккаунт"
            value={page.selected_account_id ?? ""}
            onChange={(e) => update({ account: e.target.value, tag: "" })}
          >
            {page.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.username}
              </option>
            ))}
          </select>
        )}
        {connected && (
          <button
            className="square"
            title="Обновить партии"
            onClick={() =>
              void requestSync().catch((e) => error(errorMessage(e)))
            }
          >
            {icon("Reload", 17)}
          </button>
        )}
      </div>
      <div className="filters">
        {popup && <div className="clickaway" onMouseDown={() => show("")} />}
        <div className={"find" + (popup === "search" ? " opened" : "")}>
          {icon("Search", 18)}
          <input
            ref={input}
            autoComplete="off"
            aria-label="Поиск дебюта"
            maxLength={150}
            value={f.opening ? openingName(f.opening.name) : f.query}
            placeholder="Дебют, ECO или ходы"
            onClick={() => show("search")}
            onFocus={(e) => {
              show("search");
              highlight(0);
              if (f.opening) e.target.select();
            }}
            onChange={(e) => {
              update({ opening: undefined, query: e.target.value });
              highlight(0);
              show("search");
              entries.current?.scrollTo(0, 0);
            }}
            onKeyDown={(e) => {
              if (["ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                const i = Math.max(
                  0,
                  Math.min(
                    options.length - 1,
                    hover + (e.key === "ArrowDown" ? 1 : -1),
                  ),
                );
                highlight(i);
                entries.current?.children[i]?.scrollIntoView({
                  block: "nearest",
                });
              }
              if (e.key === "Enter" && current) choose(current);
              if (e.key === "Escape" || e.key === "Tab") {
                show("");
                e.currentTarget.blur();
              }
            }}
          />
          {f.opening || f.query ? (
            <button
              aria-label="Убрать дебют"
              onClick={() => {
                update({ opening: undefined, query: "" });
                show("");
              }}
            >
              {icon("X", 12)}
            </button>
          ) : (
            <button
              aria-label="Выбрать дебют"
              onClick={() => input.current?.focus()}
            >
              {icon("DownTriangle", 11)}
            </button>
          )}
          {popup === "search" && (
            <section className="results pop">
              <div>
                <h4>Дебюты и варианты</h4>
                <div className="entries" ref={entries}>
                  {options.map((op, i) => (
                    <button
                      key={op.name + op.pgn}
                      className={op === current ? "here" : ""}
                      onMouseEnter={() => highlight(i)}
                      onClick={() => choose(op)}
                    >
                      <span className="eco">{op.eco}</span>
                      <span>{openingName(op.name)}</span>
                      <b>{page?.opening_counts[op.name] || ""}</b>
                    </button>
                  ))}
                  {!current && <p>Дебют не найден</p>}
                </div>
              </div>
              {current && (
                <aside>
                  <Mini pgn={current.pgn} />
                  <strong>{current.eco}</strong>
                  <div className="pgn">{current.pgn}</div>
                  <button
                    className="action full"
                    onClick={() => choose(current)}
                  >
                    Выбрать
                  </button>
                </aside>
              )}
            </section>
          )}
        </div>
        <select
          aria-label="Цвет"
          value={f.color}
          onChange={(e) => update({ color: e.target.value })}
        >
          <option value="">Оба цвета</option>
          <option value="white">Белыми</option>
          <option value="black">Чёрными</option>
        </select>
        <select
          aria-label="Контроль"
          value={f.speed}
          onChange={(e) => update({ speed: e.target.value })}
        >
          <option value="">Все контроли</option>
          {Object.entries(speeds).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <div className={"date" + (popup === "date" ? " opened" : "")}>
          <button
            className="full"
            onClick={() => show(popup === "date" ? "" : "date")}
          >
            {icon("Clock", 16)}
            {!f.from && !f.to
              ? "Любые даты"
              : [f.from, f.to]
                  .map((v) => (v ? v.split("-").reverse().join(".") : "…"))
                  .join(" — ")}
            {icon("DownTriangle", 10)}
          </button>
          {popup === "date" && (
            <div className="calendar pop">
              <div className="line dates">
                <label>
                  С
                  <input
                    type="date"
                    aria-label="С даты"
                    value={f.from}
                    onChange={(e) => update({ from: e.target.value })}
                  />
                </label>
                <label>
                  По
                  <input
                    type="date"
                    aria-label="По дату"
                    value={f.to}
                    onChange={(e) => update({ to: e.target.value })}
                  />
                </label>
              </div>
              <div className="line">
                <button
                  className="link"
                  onClick={() => update({ from: "", to: "" })}
                >
                  За всё время
                </button>
                <button className="action" onClick={() => show("")}>
                  Готово
                </button>
              </div>
            </div>
          )}
        </div>
        <select
          aria-label="Теги"
          value={f.tag}
          onChange={(e) => update({ tag: e.target.value })}
        >
          <option value="">Все теги</option>
          {[...new Set([...(page?.tags ?? []), f.tag])]
            .filter(Boolean)
            .map((t) => (
              <option key={t}>{t}</option>
            ))}
        </select>
        <button className="square" title="Сбросить фильтры" onClick={reset}>
          {icon("Reload", 18)}
        </button>
      </div>
      {problem && (
        <p className="red" role="alert">
          {problem}
          <button onClick={() => change(defaults)}>Сбросить</button>
        </p>
      )}
      <section ref={list} className="paper table" inert={busy || loading}>
        {!isTauri() ? (
          <p>Разбор доступен в приложении ChessPush</p>
        ) : !rows.length ? (
          <div className="empty">
            {loading ? (
              "Загрузка…"
            ) : !page?.accounts.length ? (
              <button className="action" onClick={connect}>
                Подключить Lichess
              </button>
            ) : (
              <>
                <h2>Нет подходящих партий</h2>
                <button className="link" onClick={reset}>
                  Сбросить фильтры
                </button>
              </>
            )}
          </div>
        ) : f.tab === 2 ? (
          rows.map((r) => (
            <article
              className="reviewed"
              data-game-id={r.game_id}
              key={r.game_id}
              onClick={() => open(r)}
            >
              <Mini
                fen={r.preview ?? undefined}
                flip={r.own_color === "black"}
              />
              <div className="cardtext">
                <div className="meta">
                  {date(r.started_at_ms, true)} · {speedIcon(r.speed)} {r.speed}{" "}
                  {control(r)}
                </div>
                <div className="versus">
                  <Players game={r} /> <strong>{result(r.result)}</strong>
                </div>
                {name(r)}
                <Tags values={r.tags} />
              </div>
              <div className="cardstats">
                <span>
                  {icon("Star")} Критические позиции <b>{r.critical}</b>
                </span>
                <span>
                  {icon("StudyBoard")} Мои варианты <b>{r.lines}</b>
                </span>
                <span>
                  {icon("Book")} В знаниях <b>{r.knowledge}</b>
                </span>
              </div>
              <button className="link">
                Карточка партии {icon("GreaterThan", 12)}
              </button>
            </article>
          ))
        ) : (
          <table aria-label="Свои партии">
            <thead>
              <tr>
                {[
                  "Дата",
                  "Партия",
                  "Счёт",
                  "Контроль",
                  "Дебют",
                  "Теги",
                  "Разбор",
                ].map((t, i) => (
                  <th key={t}>
                    {t}
                    {i === 0 && icon("DownTriangle", 10)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.game_id}
                  data-game-id={r.game_id}
                  onClick={() => open(r)}
                >
                  <td>
                    {date(r.started_at_ms)}
                    <span className="time">
                      {r.started_at_ms &&
                        new Date(r.started_at_ms).toLocaleTimeString("ru-RU", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                    </span>
                  </td>
                  <td>
                    <Players game={r} />
                  </td>
                  <td
                    className={
                      r.result === "1/2-1/2"
                        ? ""
                        : (r.result === "1-0") === (r.own_color === "white")
                          ? "green"
                          : "red"
                    }
                  >
                    {result(r.result)}
                  </td>
                  <td title={r.speed}>
                    <span className="time-icon">{speedIcon(r.speed)}</span>
                    {control(r)}
                  </td>
                  <td>{name(r)}</td>
                  <td>
                    <Tags values={r.tags} />
                  </td>
                  <td>
                    <button
                      className={
                        r.reviewed ? "green" : r.document_id ? "link" : ""
                      }
                    >
                      {icon(
                        r.reviewed
                          ? "Checkmark"
                          : r.document_id
                            ? "Pencil"
                            : "PlayTriangle",
                        13,
                      )}
                      {r.reviewed
                        ? "Карточка"
                        : r.document_id
                          ? "Продолжить"
                          : "Начать"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {total > limit && (
        <nav className="review-pagination">
          <span>
            {offset + 1}–{offset + rows.length} из {total}
          </span>
          <button
            aria-label="Предыдущая страница партий"
            disabled={!offset}
            onClick={() => turn(offset - limit)}
          >
            {icon("LessThan", 14)}
          </button>
          <button
            aria-label="Следующая страница партий"
            disabled={offset + limit >= total}
            onClick={() => turn(offset + limit)}
          >
            {icon("GreaterThan", 14)}
          </button>
        </nav>
      )}
    </main>
  );
}
