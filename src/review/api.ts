import { Channel, invoke } from "@tauri-apps/api/core";
import type { KnowledgeDocument, KnowledgeShape } from "../knowledge/types";
import type { Evaluation, Observation, StoredGame } from "../statistics/api";

export interface ReviewTarget {
  gameId: string;
  accountId?: string;
  revision?: number;
  ply?: number;
  variation?: {
    document_id: string;
    revision: number;
    chapter_id: string;
    node_id: string;
  };
  requestId?: number;
}
export interface ReviewFilter {
  account_id?: string | null;
  openings?: string[];
  opening_pgn?: string;
  in_progress?: boolean;
  color?: string | null;
  speed?: string | null;
  tag?: string | null;
  reviewed?: boolean | null;
  since_ms?: number | null;
  until_ms?: number | null;
  offset?: number;
  limit?: number;
}
export interface ReviewRow {
  game_id: string;
  account_id: string;
  source_revision: number;
  white: string;
  black: string;
  white_rating: number | null;
  black_rating: number | null;
  result: string;
  own_color: string;
  started_at_ms: number | null;
  speed: string;
  opening: string | null;
  eco: string | null;
  tags: string[];
  reviewed: boolean;
  document_id: string | null;
  initial_seconds: number | null;
  increment_seconds: number | null;
  critical: number;
  lines: number;
  knowledge: number;
  preview: string | null;
  analysis_status: string;
  analysis_error: string | null;
  analysis_progress: { progress: number; total: number } | null;
}
export interface ReviewPage {
  accounts: Observation[];
  selected_account_id: string | null;
  total: number;
  counts: number[];
  opening_counts: Record<string, number>;
  tags: string[];
  rows: ReviewRow[];
}
export interface OpenReview {
  game: StoredGame;
  document: KnowledgeDocument;
  knowledge: Record<string, string[]>;
  chapter_id: string;
  node_id: string;
  reviewed: boolean;
  analysis_status: string;
  source_nodes: { ply: number; chapter_id: string; node_id: string }[];
}
export interface ReviewEvaluation {
  evaluation: Evaluation;
  engine: { name: string; profile_id: string; binary_hash: string };
}
export const listReviews = (request: ReviewFilter) =>
  invoke<ReviewPage>("game_review_list", { request });
export const openReview = (target: ReviewTarget) =>
  invoke<OpenReview>("game_review_open", {
    gameId: target.gameId,
    accountId: target.accountId ?? null,
    sourceRevision: target.revision ?? null,
  });
export const markReview = (
  gameId: string,
  accountId: string,
  sourceRevision: number,
  reviewed: boolean,
) =>
  invoke<void>("game_review_mark", {
    gameId,
    accountId,
    sourceRevision,
    reviewed,
  });
export const saveReviewKnowledge = (
  documentId: string,
  expectedRevision: number,
  chapterId: string,
  nodeId: string,
  title: string,
  scope: "position" | "branch" | "game",
  comment?: string,
  end_id?: string,
) =>
  invoke<KnowledgeDocument>("game_review_save_knowledge", {
    request: {
      document_id: documentId,
      expected_revision: expectedRevision,
      chapter_id: chapterId,
      node_id: nodeId,
      title,
      scope,
      comment,
      end_id,
    },
  });
export type Grade = "??" | "?" | "?!" | "ok" | "!?" | "!" | "!!";
export type ReviewAction =
  | { type: "grade"; value: Grade | null }
  | { type: "point"; cp: number | null }
  | { type: "critical"; value: boolean }
  | { type: "line"; previous?: string; moves: string[]; guess: number }
  | { type: "remove"; end_id: string }
  | { type: "tags"; game: boolean; tags: string[] }
  | { type: "comment" | "conclusion"; text: string }
  | { type: "shapes"; shapes: KnowledgeShape[] };
export const editReview = (
  doc: KnowledgeDocument,
  nodeId: string,
  action: ReviewAction,
) =>
  invoke<KnowledgeDocument>("game_review_edit", {
    request: {
      document_id: doc.id,
      expected_revision: doc.revision,
      node_id: nodeId,
      action,
    },
  });
export interface Evidence {
  node_id: string;
  evaluation: Evaluation;
  grade: Grade | null;
}
export interface Progress {
  name: string;
  position: Evidence;
  done: number;
  total: number;
}
export function compareReview(
  doc: KnowledgeDocument,
  requestId: string,
  update: (progress: Progress) => void,
) {
  const progress = new Channel<Progress>();
  progress.onmessage = update;
  return invoke<{ engine: ReviewEvaluation["engine"]; positions: Evidence[] }>(
    "game_review_compare",
    { documentId: doc.id, revision: doc.revision, requestId, progress },
  );
}
export const evaluateReview = (
  documentId: string,
  revision: number,
  chapterId: string,
  nodeId: string,
  requestId: string,
) =>
  invoke<ReviewEvaluation>("game_review_evaluate", {
    documentId,
    revision,
    chapterId,
    nodeId,
    requestId,
  });
export const cancelReviewEvaluation = (requestId: string) =>
  invoke<void>("game_review_cancel_evaluation", { requestId });

export function analysisLabel(status: string): string {
  return (
    (
      {
        not_configured: "Без движка",
        not_queued: "Нет анализа",
        queued: "В очереди",
        running: "Анализируется",
        paused: "Пауза",
        retryable_failed: "Ошибка анализа",
        permanent_failed: "Ошибка анализа",
        cancelled: "Отменён",
        succeeded: "Готов",
      } as Record<string, string>
    )[status] ?? status
  );
}
