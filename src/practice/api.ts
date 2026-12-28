import { invoke } from "@tauri-apps/api/core";
import type { Observation } from "../statistics/api";
import type { DocumentNavigation } from "../knowledge/types";
import type { OpenReview } from "../review/api";

export type Source =
  | {
      type: "game";
      game_id: string;
      revision: number;
      account_id: string;
      ply: number;
    }
  | {
      type: "document";
      document_id: string;
      revision: number;
      chapter_id: string;
      node_id: string;
      review?: { account_id: string; game_id: string; revision: number };
    };
export type Mode = "move" | "calculation" | "refutation";
export interface Exercise {
  source: Source;
  mode: Mode;
}
export interface Target {
  exercises: Exercise[];
  requestId?: number;
}
export interface Filter {
  account_id?: string;
  speed?: string;
  limit?: number;
  game_id?: string;
}
export interface Example {
  source: Source;
  title: string;
  number: string;
  phase: string;
  control: string;
  clock: number | null;
  spent: number | null;
  loss: number | null;
  kind: string;
  refutable: boolean;
}
export interface Prompt {
  fen: string;
  side: "white" | "black";
  clock: number | null;
  attempt_id: string;
  saved: boolean;
  engine: boolean;
  last_move: string | null;
  challenge: string | null;
  personal: boolean;
}
export type Outcome = "white" | "equal" | "black";
export interface Input {
  moves: string;
  prediction: Outcome | null;
}
export interface Attempt extends Exercise {
  attempt_id: string;
  elapsed_ms: number;
  limit_seconds: number;
  assisted: boolean;
  reveal: boolean;
  lines: Input[];
  blind: boolean;
}
export interface Step {
  uci: string;
  san: string;
  correct: boolean | null;
  best: string | null;
  loss: number | null;
  reply: string[];
}
export interface Report {
  verdict: string;
  elapsed_ms: number;
  limit_seconds: number;
  due_ms: number;
  answered_ms: number;
  assisted: boolean;
  cause: string;
  played: string | null;
  reference: string[];
  blind: boolean;
  challenge: string | null;
  played_loss: number | null;
  played_reply: string[];
  best: string[];
  engine_error: string | null;
  lines: {
    steps: Step[];
    prediction: Outcome | null;
    outcome: Outcome | null;
    evaluation: string | null;
  }[];
}
export interface Overview {
  account_id: string | null;
  accounts: Observation[];
  engine: boolean;
  games: number;
  analysed: number;
  decisions: number;
  missed: number;
  suggestions: Example[];
  groups: Record<
    string,
    { total: number; missed: number; examples: Example[] }
  >;
  items: (Exercise & {
    title: string;
    attempts: number;
    available: boolean;
    due_ms: number;
  })[];
  history: (Exercise & { report: Report })[];
}
export const overview = (filter: Filter) =>
  invoke<Overview>("practice_overview", { filter });
export const start = (exercise: Exercise) =>
  invoke<Prompt>("practice_open", { ...exercise });
export const submit = (request: Attempt) =>
  invoke<Report>("practice_submit", { request });
export const hint = (exercise: Exercise, attemptId: string) =>
  invoke<string>("practice_hint", { ...exercise, attemptId });
export const cancel = (attemptId: string) =>
  invoke<void>("practice_cancel", { attemptId });
export const change = (
  source: Source,
  action:
    | { type: "save"; mode: Mode; saved: boolean }
    | { type: "cause"; cause: string },
) => invoke<void>("practice_change", { source, action });

export function sourceFor(
  position: DocumentNavigation,
  review?: OpenReview,
): Source {
  const actual = review?.source_nodes.find(
    (n) =>
      n.chapter_id === position.chapter_id && n.node_id === position.node_id,
  );
  if (review && actual)
    return {
      type: "game",
      game_id: review.game.id,
      revision: review.game.movetext_revision,
      account_id: review.game.account_id,
      ply: actual.ply,
    };
  return {
    type: "document",
    document_id: position.document_id,
    revision: position.revision,
    review: review
      ? {
          game_id: review.game.id,
          revision: review.game.movetext_revision,
          account_id: review.game.account_id,
        }
      : undefined,
    chapter_id: position.chapter_id,
    node_id: position.node_id,
  };
}
