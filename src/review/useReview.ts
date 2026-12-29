import { useEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../api";
import { useEngineProfile } from "../statistics/EngineProfile";
import type { KnowledgeDocument } from "../knowledge/types";
import {
  cancelReviewEvaluation,
  compareReview,
  editReview,
  markReview,
  saveReviewKnowledge,
  type OpenReview,
  type ReviewAction,
} from "./api";
import { reviewModel, type Scores } from "./model";
import type { Material } from "./Controls";

// Serialize writes against the last acknowledged document revision. Text is
// coalesced while typing, then flushed before navigation, export and completion.
export function useReview(review: OpenReview) {
  const [doc, setDoc] = useState(review.document),
    current = useRef(doc);
  const [links, setLinks] = useState(review.knowledge);
  const [problem, error] = useState(""),
    [busy, lock] = useState(false),
    [reviewed, mark] = useState(review.reviewed);
  const model = useMemo(() => reviewModel(review, doc), [review, doc]);
  const done = reviewed && model.total > 0 && !model.missing.length;
  const tail = useRef(Promise.resolve());
  const pending = useRef<{ node: string; action: ReviewAction } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  function enqueue(node: string, action: ReviewAction) {
    const run = tail.current.then(async () => {
      const next = await editReview(current.current, node, action);
      current.current = next;
      setDoc(next);
    });
    tail.current = run.catch((e) => {
      error(errorMessage(e));
      if (action.type === "comment" || action.type === "conclusion")
        pending.current ??= { node, action };
    });
    return run;
  }
  function flush() {
    clearTimeout(timer.current);
    const change = pending.current;
    pending.current = null;
    return change ? enqueue(change.node, change.action) : tail.current;
  }
  function text(node: string, action: ReviewAction) {
    if (
      pending.current &&
      (pending.current.node !== node ||
        pending.current.action.type !== action.type)
    )
      void flush();
    pending.current = { node, action };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 500);
  }
  useEffect(() => {
    const write = () => void flush();
    window.addEventListener("pagehide", write);
    return () => {
      window.removeEventListener("pagehide", write);
      write();
    };
  }, []);
  async function run(
    task: (document: KnowledgeDocument) => void | Promise<void>,
  ) {
    if (busy) return;
    lock(true);
    error("");
    try {
      await flush();
      if (pending.current) await flush();
      await task(current.current);
    } catch (e) {
      error(errorMessage(e));
    } finally {
      lock(false);
    }
  }
  const edit = (node: string, action: ReviewAction, after?: () => void) => {
    // Keep rapid input ordered without blocking the next keystroke. The
    // "Без замечаний →" action still waits for its write before navigating.
    if (
      action.type === "shapes" ||
      action.type === "point" ||
      (action.type === "grade" && !after)
    ) {
      void enqueue(node, action);
      return;
    }
    return run(async () => {
      await enqueue(node, action);
      after?.();
    });
  };
  const complete = (value: boolean, after: () => void) =>
    run(async () => {
      const game = review.game;
      await markReview(game.id, game.account_id, game.movetext_revision, value);
      mark(value);
      after();
    });
  const extract = (node: string, m: Material, after: () => void) =>
    run(async (d) => {
      const saved = await saveReviewKnowledge(
        d.id,
        d.revision,
        review.chapter_id,
        node,
        m.title,
        m.scope,
        m.comment,
        m.endId,
      );
      setLinks((l) => ({ ...l, [node]: [saved.id, ...(l[node] ?? [])] }));
      after();
    });
  return {
    model,
    done,
    problem,
    error,
    busy,
    edit,
    run,
    flush,
    text,
    complete,
    extract,
    links,
  };
}

export function useComparison(enabled: boolean, doc: KnowledgeDocument) {
  const { identity } = useEngineProfile();
  const [attempt, retry] = useState(0),
    [paused, pause] = useState(false);
  const [scores, set] = useState<Scores>({}),
    [name, identify] = useState(identity?.name ?? "Stockfish");
  const [progress, update] = useState(""),
    [failure, fail] = useState("");
  useEffect(() => {
    if (!enabled) {
      set({});
      pause(false);
      return;
    }
    if (paused) return;
    let active = true;
    const id = crypto.randomUUID();
    identify(identity?.name ?? "Stockfish");
    fail("");
    update("Запуск…");
    set({});
    void compareReview(doc, id, (p) => {
      if (!active) return;
      identify(p.name);
      set((prev) => ({ ...prev, [p.position.node_id]: p.position }));
      update(`${p.done} / ${p.total}`);
    })
      .then((result) => {
        if (!active) return;
        identify(result.engine.name);
        set(Object.fromEntries(result.positions.map((p) => [p.node_id, p])));
      })
      .catch((e) => {
        if (active) fail(errorMessage(e));
      })
      .finally(() => {
        if (active) {
          active = false;
          update("");
        }
      });
    return () => {
      if (active) {
        active = false;
        void cancelReviewEvaluation(id).catch(() => {});
      }
    };
    // Comments, tags and conclusions don't change the engine's search context.
  }, [enabled, doc.id, paused, attempt, identity?.profile_id]);
  return {
    scores,
    name,
    progress,
    paused,
    failure,
    cancel: () => pause(true),
    resume: () => {
      pause(false);
      retry((n) => n + 1);
    },
  };
}
export type ComparisonState = ReturnType<typeof useComparison>;
