import { invoke } from "@tauri-apps/api/core";
import type { Filter, Observation } from "./api";
import { catalogue, matchOpenings, openingName } from "../review/openings";

export interface OpeningCoverage {
  covered_decisions: number;
  total_decisions: number;
  percent: number | null;
  games: number;
  depth_moves: number;
  version: string;
  source: string;
  repertoire_documents: number;
}
export interface OpeningSummaryRow {
  color: "white" | "black";
  preview_fen: string | null;
  preview_last_move: [string, string] | null;
  preview_pgn: string | null;
  preview_source: string | null;
  coverage: OpeningCoverage;
  eco: string | null;
  name: string | null;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
  game_ids: string[];
  graph_line?: string[];
}
export interface OpeningSummary {
  accounts: Observation[];
  active_account_id: string | null;
  selected_account_id: string | null;
  color: "white" | "black";
  coverage_depth_moves: number;
  coverage_version: string;
  total_games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number | null;
  rows: OpeningSummaryRow[];
}
export type Summaries = Record<"white" | "black", OpeningSummary>;
export const getOpeningTables = (filter: Filter) =>
  invoke<Summaries>("statistics_opening_tables", { filter });
export type OpeningKey = Pick<OpeningSummaryRow, "name" | "eco" | "color">;
export const openingId = (row: OpeningKey) =>
  JSON.stringify([row.color, row.eco, row.name]);
export const openingTitle = (row: OpeningKey) =>
  row.name ? openingName(row.name) : "Дебют не определён";
export function openingIndex(summaries: Summaries | null, side: string) {
  return catalogue(
    (summaries ? [...summaries.white.rows, ...summaries.black.rows] : [])
      .filter((row) => !side || row.color === side)
      .map((row) => ({
        row,
        name: row.name ?? openingTitle(row),
        eco: row.eco ?? "",
        pgn: row.preview_pgn ?? "",
      })),
  );
}
export function visibleOpenings(
  data: ReturnType<typeof openingIndex>,
  search: string,
  key: OpeningSort,
  direction: "asc" | "desc",
) {
  return sortOpenings(
    matchOpenings(data, search).map((item) => item.row),
    key,
    direction,
  );
}

export type OpeningSort =
  "eco" | "name" | "games" | "wins" | "draws" | "losses" | "score" | "coverage";
export function sortOpenings(
  rows: OpeningSummaryRow[],
  key: OpeningSort,
  direction: "asc" | "desc",
) {
  return [...rows].sort((a, b) => {
    const left =
        key === "coverage"
          ? a.coverage.percent
          : key === "name" && a.name
            ? openingTitle(a)
            : a[key],
      right =
        key === "coverage"
          ? b.coverage.percent
          : key === "name" && b.name
            ? openingTitle(b)
            : b[key];
    // Unknown classification remains explicit and always follows known values.
    if (left == null && right != null) return 1;
    if (right == null && left != null) return -1;
    const compared =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left ?? "").localeCompare(String(right ?? ""), "ru", {
            numeric: true,
          });
    return (
      (direction === "desc" ? -compared : compared) ||
      (a.name ?? "").localeCompare(b.name ?? "", "ru") ||
      (a.eco ?? "").localeCompare(b.eco ?? "")
    );
  });
}
