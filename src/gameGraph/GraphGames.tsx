import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../api";
import { controlLabel } from "../control";
import type { Filter } from "../statistics/api";
import { icon, Side } from "../statistics/ResultsBar";
import { graphEvidence, type EvidencePage, type Projection } from "./api";

export type OpenGame = (
  id: string,
  ply: number,
  revision: number,
  accountId: string,
) => void;
export function GraphGames({
  projection,
  scope,
  open,
}: {
  projection: Projection;
  scope: Filter;
  open: OpenGame;
}) {
  const [page, set] = useState<EvidencePage | null>(null);
  const [offset, seek] = useState(0),
    [error, fail] = useState(""),
    [retry, refresh] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const {
    selected_key,
    initial_fen,
    line,
    all_paths,
    selected,
    index_revision,
  } = projection;
  useEffect(() => {
    if (!selected.games) return;
    let live = true;
    fail("");
    graphEvidence(scope, selected_key, null, offset, {
      initial_fen,
      line,
      all_paths,
    })
      .then((result) => {
        if (!live) return;
        if (!result.rows.length && offset > 0) {
          seek(0);
          return;
        }
        set(result);
        if (result.offset !== page?.offset) list.current?.scrollTo(0, 0);
      })
      .catch((e) => {
        if (live) fail(errorMessage(e));
      });
    return () => {
      live = false;
    };
  }, [index_revision, selected.games, offset, retry]);
  if (!selected.games) return null;
  const many = page && (page.has_more || page.offset > 0);
  const visits = selected.games !== selected.visits;
  return (
    <section className="graph-evidence" aria-label="Партии в позиции">
      <header>
        <h3>
          {visits ? "Посещения" : "Партии в позиции"} ·{" "}
          {visits ? selected.visits : selected.games}
        </h3>
        {many && (
          <div>
            <span>
              {page.offset + 1}–{page.offset + page.rows.length}
            </span>
            <button
              aria-label="Предыдущие партии"
              disabled={!page.offset || offset !== page.offset}
              onClick={() => seek(Math.max(0, offset - 50))}
            >
              {icon("LessThan", 13)}
            </button>
            <button
              aria-label="Следующие партии"
              disabled={!page.has_more || offset !== page.offset}
              onClick={() => seek(offset + 50)}
            >
              {icon("GreaterThan", 13)}
            </button>
          </div>
        )}
      </header>
      {error ? (
        <div role="alert">
          {error}
          <button onClick={() => refresh(retry + 1)}>Повторить</button>
        </div>
      ) : (
        <div
          ref={list}
          className="graph-evidence-list"
          aria-busy={page?.offset !== offset}
        >
          <table>
            <colgroup>
              <col className="ev-date" />
              <col />
              <col className="ev-result" />
              <col className="ev-clock" />
              <col className="ev-arrow" />
            </colgroup>
            <thead>
              <tr>
                <th>Дата</th>
                <th>Соперник</th>
                <th>Счёт</th>
                <th>Контроль</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {page?.rows.map((row) => {
                const { game_id, ply, revision } = row.reference;
                const name = row.own_color === "black" ? row.white : row.black;
                return (
                  <tr
                    key={`${game_id}:${ply}`}
                    onClick={() => open(game_id, ply, revision, row.account_id)}
                    title={`${row.white} — ${row.black} · ${ply ? `${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}${row.san}` : "Начало"}`}
                  >
                    <td>
                      {row.timestamp_ms == null
                        ? "—"
                        : new Date(row.timestamp_ms).toLocaleDateString(
                            "ru-RU",
                          )}
                    </td>
                    <td>
                      <button>
                        <Side color={row.own_color} />
                        {name}{" "}
                        <span>
                          {row.opponent_rating}
                          {visits &&
                            (ply
                              ? ` · ${Math.ceil(ply / 2)}${ply % 2 ? "." : "…"}${row.san}`
                              : " · Начало")}
                        </span>
                      </button>
                    </td>
                    <td
                      className={
                        row.outcome === "win"
                          ? "stat-wins"
                          : row.outcome === "loss"
                            ? "stat-losses"
                            : ""
                      }
                    >
                      {row.result === "1/2-1/2"
                        ? "½–½"
                        : row.result.replace("-", "–")}
                    </td>
                    <td>
                      {row.control === "unknown"
                        ? "—"
                        : controlLabel(row.control)}
                    </td>
                    <td>{icon("GreaterThan", 11)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
