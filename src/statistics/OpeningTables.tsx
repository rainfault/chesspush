import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { BoardSession } from "../chess/BoardSession";
import { ChessBoard } from "../chess/ChessBoard";
import { number } from "./format";
import { icon, percent, ResultsBar, Side } from "./ResultsBar";
import {
  openingId,
  openingIndex,
  openingTitle,
  visibleOpenings,
  type OpeningSummaryRow,
  type OpeningSort,
  type Summaries,
} from "./openingSummary";

function Preview({ row, open }: { row: OpeningSummaryRow; open: () => void }) {
  const session = useMemo(() => {
    const board = new BoardSession();
    if (row.preview_pgn) board.loadPgn(row.preview_pgn);
    else if (row.preview_fen) board.loadFen(row.preview_fen);
    board.orientation = row.color;
    return board;
  }, [row.preview_fen, row.preview_pgn, row.color]);
  const c = row.coverage;
  return (
    <aside
      className="opening-preview"
      data-fen={session.fen}
      data-color={row.color}
      aria-label="Позиция дебюта"
    >
      <ChessBoard
        session={session}
        key={openingId(row)}
        revision={session.revision}
        readOnly
        onChange={() => {}}
      />
      <div className="opening-info">
        <h2 title={openingTitle(row)}>
          <Side color={row.color} />
          {row.eco && <span>{row.eco}</span>}
          {openingTitle(row)}
        </h2>
        {row.preview_pgn && (
          <div className="opening-notation">{row.preview_pgn}</div>
        )}
        <div className="opening-counts">
          <span>
            Партии <b>{number(row.games)}</b>
          </span>
          <span className="stat-wins">В {row.wins}</span>
          <span>Н {row.draws}</span>
          <span className="stat-losses">П {row.losses}</span>
          <b>{percent(row.score)}</b>
        </div>
        {c.total_decisions > 0 && (
          <div className="opening-counts">
            <span>Репертуар до {c.depth_moves}-го хода</span>
            <b>
              {number(c.covered_decisions)} / {number(c.total_decisions)}
            </b>
          </div>
        )}
      </div>
      <button className="primary opening-go" onClick={open}>
        {icon("StudyBoard", 18)} Открыть граф партий
      </button>
    </aside>
  );
}

export function OpeningTables({
  summaries,
  side,
  loading,
  busy,
  onAuthenticate,
  onOpenOpening,
  contextKey,
}: {
  summaries: Summaries | null;
  side: string;
  loading: boolean;
  busy: boolean;
  onAuthenticate: () => void;
  onOpenOpening: (row: OpeningSummaryRow) => void;
  contextKey: string;
}) {
  const [search, find] = useState(""),
    [key, order] = useState<OpeningSort>("games"),
    [desc, reverse] = useState(true);
  const [selected, pick] = useState(""),
    [hover, show] = useState("");
  const [limit, more] = useState(80);
  const scroll = useRef<HTMLDivElement>(null);
  const index = useMemo(() => openingIndex(summaries, side), [summaries, side]);
  const rows = useMemo(
    () => visibleOpenings(index, search, key, desc ? "desc" : "asc"),
    [index, search, key, desc],
  );
  const current = rows.find((r) => openingId(r) === selected) ?? rows[0];
  const preview = hover
    ? (rows.find((r) => openingId(r) === hover) ?? current)
    : current;
  const total = rows.reduce((n, r) => n + r.games, 0);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0);
    show("");
    more(80);
  }, [contextKey, side, search, key, desc]);
  const sort = (k: OpeningSort, label: string, hint?: string) => (
    <button
      title={hint}
      aria-pressed={key === k}
      onClick={() => {
        order(k);
        reverse(k === key ? !desc : k !== "name" && k !== "eco");
      }}
    >
      {label}
      {key === k && icon(desc ? "DownTriangle" : "UpTriangle", 10)}
    </button>
  );
  if (!summaries)
    return (
      <div className="stats-empty" role="status">
        {loading ? "Загрузка дебютов…" : ""}
      </div>
    );
  if (!summaries.white.accounts.length)
    return (
      <div className="stats-empty">
        <button className="primary" onClick={onAuthenticate} disabled={busy}>
          Подключить Lichess
        </button>
      </div>
    );
  return (
    <div className="opening-explorer">
      <section className="opening-tables">
        <header>
          <label className="opening-find">
            {icon("Search")}
            <input
              type="search"
              className="opening-search"
              placeholder="Дебют, ECO или ходы"
              aria-label="Поиск дебютов"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
          </label>
          <span>
            Партии <b>{number(total)}</b>
          </span>
        </header>
        <div
          className="opening-scroll"
          ref={scroll}
          onMouseLeave={() => show("")}
          onScroll={({ currentTarget: e }) => {
            show("");
            if (
              limit < rows.length &&
              e.scrollTop + e.clientHeight >= e.scrollHeight - 120
            )
              more(limit + 80);
          }}
        >
          <table aria-label="Статистика дебютов">
            <colgroup>
              <col className="op-eco" />
              <col />
              <col className="op-num" />
              <col className="op-results" />
              <col className="op-score" />
              <col className="op-book" />
              <col className="op-next" />
            </colgroup>
            <thead>
              <tr>
                <th>{sort("eco", "ECO")}</th>
                <th>{sort("name", "Дебют")}</th>
                <th
                  aria-sort={
                    key === "games"
                      ? desc
                        ? "descending"
                        : "ascending"
                      : "none"
                  }
                >
                  {sort("games", "Партии")}
                </th>
                <th>
                  {sort("wins", "В", "Победы")} / {sort("draws", "Н", "Ничьи")}{" "}
                  / {sort("losses", "П", "Поражения")}
                </th>
                <th>{sort("score", "Очки", "Доля набранных очков")}</th>
                <th>
                  {sort(
                    "coverage",
                    "Репертуар",
                    "Доля своих ходов в репертуаре",
                  )}
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((row) => {
                const id = openingId(row),
                  c = row.coverage;
                const pin = () => {
                  pick(id);
                  show("");
                };
                const open = () => {
                  pin();
                  onOpenOpening(row);
                };
                return (
                  <tr
                    key={id}
                    className={preview === row ? "previewed" : ""}
                    data-color={row.color}
                    data-eco={row.eco ?? ""}
                    data-preview-fen={row.preview_fen ?? ""}
                    onMouseEnter={() => show(id)}
                    onFocusCapture={pin}
                    onClick={pin}
                    onDoubleClick={open}
                  >
                    <td>
                      <Side color={row.color} />
                      {row.eco ?? "—"}
                    </td>
                    <td>
                      <button
                        className="opening-name"
                        title={openingTitle(row)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            open();
                          }
                        }}
                      >
                        {openingTitle(row)}
                      </button>
                    </td>
                    <td>{number(row.games)}</td>
                    <td>
                      <ResultsBar result={row} />
                    </td>
                    <td>{percent(row.score)}</td>
                    <td
                      className="opening-coverage"
                      title={`${c.covered_decisions} из ${c.total_decisions} своих ходов в ${c.games} партиях; до ${c.depth_moves}-го хода; ${c.repertoire_documents} PGN`}
                    >
                      {c.percent != null && c.repertoire_documents > 0 && (
                        <span className="coverage-meter" aria-hidden>
                          <span style={{ width: `${c.percent}%` }} />
                        </span>
                      )}
                      {percent(c.percent)}
                    </td>
                    <td>
                      <button
                        aria-label={`Открыть граф: ${openingTitle(row)}`}
                        title="Открыть граф партий"
                        onClick={open}
                      >
                        {icon("GreaterThan", 12)}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <div className="stats-empty">
              {search ? "Ничего не найдено" : "Нет партий в выборке"}
            </div>
          )}
          {rows.length > limit && (
            <button onClick={() => more(limit + 80)}>
              Ещё {rows.length - limit}
            </button>
          )}
        </div>
      </section>
      {preview && <Preview row={preview} open={() => onOpenOpening(preview)} />}
    </div>
  );
}
