import { useEffect, useRef, useState } from "react";
import { errorMessage } from "../api";
import type { KnowledgeTarget } from "../knowledge/Knowledge";
import type { DocumentPosition } from "../knowledge/types";
import type { AccountStatus } from "../lichess";
import type { Target } from "../practice/api";
import { openReview, type OpenReview, type ReviewTarget } from "./api";
import { Library } from "./Library";
import { ReviewTree } from "./ReviewTree";
import { Studio } from "./Studio";
import { loadFilters, storeFilters, type Filters } from "./openings";
import { reviewModel } from "./model";
import "./review.css";
import "./studio.css";

interface Props {
  active: boolean;
  account: AccountStatus;
  initialTarget?: ReviewTarget;
  onOpenKnowledge: (target: KnowledgeTarget) => void;
  onOpenGraph: (position: DocumentPosition) => void;
  onSettings: () => void;
  onAuthenticate: () => void;
  onPractice?: (target: Target) => void;
}
interface Session {
  version: number;
  review: OpenReview;
  target: ReviewTarget;
  card: boolean;
  tree?: { chapterId: string; nodeId: string };
  unlocked: boolean;
}
export function GameReview(props: Props) {
  const { active, initialTarget } = props;
  const [f, set] = useState(loadFilters),
    [offset, turn] = useState(0);
  const [session, select] = useState<Session>(),
    [busy, lock] = useState(false),
    [problem, error] = useState("");
  const request = useRef(0);
  const change = (next: Filters) => {
    set(next);
    turn(0);
  };
  async function open(target: ReviewTarget, card = false) {
    const version = ++request.current;
    lock(true);
    error("");
    try {
      const review = await openReview(target);
      if (version !== request.current) return;
      const v = target.variation;
      if (
        v &&
        (v.document_id !== review.document.id ||
          v.revision !== review.document.revision)
      )
        throw new Error("Разбор изменился. Выбери позицию заново.");
      const incomplete =
        review.source_nodes.length !== review.game.replay.nodes.length;
      const unlocked =
        !incomplete &&
        review.reviewed &&
        review.game.replay.nodes.length > 1 &&
        !reviewModel(review, review.document).missing.length;
      select({
        version,
        review,
        target,
        unlocked,
        card: card && unlocked,
        tree: v
          ? { chapterId: v.chapter_id, nodeId: v.node_id }
          : incomplete
            ? { chapterId: review.chapter_id, nodeId: review.node_id }
            : undefined,
      });
      window.scrollTo(0, 0);
    } catch (e) {
      if (version === request.current) error(errorMessage(e));
    } finally {
      if (version === request.current) lock(false);
    }
  }
  useEffect(() => {
    if (initialTarget) void open(initialTarget);
  }, [initialTarget?.requestId]);
  const close = (completed: boolean) => {
    request.current++;
    select(undefined);
    error("");
    lock(false);
    if (completed && f.tab !== 2) {
      const next = { ...f, tab: 2 };
      change(next);
      storeFilters(next);
    }
    window.scrollTo(0, 0);
  };
  return (
    <div className="game-review-page" hidden={!active}>
      {problem && (
        <div className="review-error error" role="alert">
          {problem}
          <button onClick={() => close(false)}>К партиям</button>
        </div>
      )}
      {session?.tree ? (
        <ReviewTree
          key={session.version}
          {...props}
          review={session.review}
          address={session.tree}
          unlocked={session.unlocked}
          onClose={() => {
            if (
              session.review.source_nodes.length !==
              session.review.game.replay.nodes.length
            )
              close(false);
            else void open({ ...session.target, variation: undefined });
          }}
        />
      ) : (
        <div className="review-ui">
          {session ? (
            <Studio
              key={session.version}
              active={active}
              review={session.review}
              requested={session.target.ply}
              card={session.card}
              close={close}
              settings={props.onSettings}
              knowledge={(id) =>
                props.onOpenKnowledge({ documentId: id, requestId: Date.now() })
              }
              tree={(doc, p, nodeId, unlocked) =>
                select({
                  ...session,
                  target: { ...session.target, ply: p },
                  review: {
                    ...session.review,
                    document: doc,
                    reviewed: unlocked,
                  },
                  tree: { chapterId: session.review.chapter_id, nodeId },
                  unlocked,
                })
              }
            />
          ) : (
            <Library
              active={active}
              f={f}
              change={change}
              offset={offset}
              turn={turn}
              connect={props.onAuthenticate}
              connected={props.account.status === "connected"}
              busy={busy}
              open={(r) =>
                void open(
                  {
                    gameId: r.game_id,
                    accountId: r.account_id,
                    revision: r.source_revision,
                  },
                  r.reviewed,
                )
              }
            />
          )}
        </div>
      )}
    </div>
  );
}
