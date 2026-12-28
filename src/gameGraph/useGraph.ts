import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { INITIAL_FEN } from "chessops/fen";
import { BoardSession } from "../chess/BoardSession";
import { errorMessage } from "../api";
import { listDocuments } from "../knowledge/api";
import type {
  DocumentSummary,
  DocumentPosition,
  KnowledgeLink,
} from "../knowledge/types";
import type { Filter } from "../statistics/api";
import {
  graphQuery,
  loadGraphState,
  saveGraphState,
  type Projection,
} from "./api";
import { pushRoute, restoreHistory, type Route } from "./navigation";

export function knowledgeLinks(projection: Projection) {
  const context = {
    provenance: "game_graph",
    initial_fen: projection.initial_fen,
    path_uci: projection.line,
  };
  const links: KnowledgeLink[] = [
    {
      target: { type: "position", position_key: projection.selected_key },
      ...context,
    },
  ];
  if (projection.branch_example)
    links.push({
      target: { type: "occurrence", ...projection.branch_example },
      ...context,
    });
  return links;
}

export function useGraph({
  filter,
  generation,
  grouped,
  openPositionRequest,
  onPositionRequestHandled,
}: {
  filter: Filter;
  generation: string;
  grouped: boolean;
  openPositionRequest?: DocumentPosition;
  onPositionRequestHandled?: () => void;
}) {
  const account = filter.account_id ?? null;
  const side = filter.color === "black" ? "black" : "white";
  const [history, setHistory] = useState(() =>
    restoreHistory(null, INITIAL_FEN),
  );
  const [hydrated, ready] = useState(false);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [includeKnowledge, setIncludeKnowledge] = useState(true);
  const [arrows, setArrows] = useState(true);
  const [allPaths, setAllPaths] = useState(grouped);
  const [error, fail] = useState("");
  const [loading, wait] = useState(false);
  const [projection, setProjection] = useState<Projection | null>(null);
  const [revision, refresh] = useReducer((n) => n + 1, 0);
  const [painted, paint] = useReducer((n) => n + 1, 0);
  const [session] = useState(() => new BoardSession());
  const saved = useRef<unknown>(null);
  const applied = useRef("");
  const route = history.entries[history.cursor];
  const navigate = useCallback(
    (next: Route) => setHistory((h) => pushRoute(h, next)),
    [],
  );
  const attached = useMemo(
    () =>
      documents
        .filter(
          (d) =>
            (d.kind === "repertoire" || d.kind === "study") &&
            d.attachment &&
            d.attachment_active &&
            (d.side === side || d.side === "both"),
        )
        .map((d) => d.id),
    [documents, side],
  );
  const { line, position_key, ...scope } = filter;
  const external = JSON.stringify([line, position_key, openPositionRequest]);
  const routeKey = JSON.stringify([scope, route, allPaths]);
  const contextKey = JSON.stringify([
    routeKey,
    includeKnowledge,
    attached,
    documents.map((d) => [d.id, d.revision]),
  ]);
  const pending = applied.current !== contextKey;
  useEffect(() => {
    let live = true;
    ready(false);
    saved.current = null;
    Promise.all([loadGraphState(account), listDocuments()])
      .then(([state, docs]) => {
        if (!live) return;
        setDocuments(docs);
        const prefs = state as {
          history?: unknown;
          include_knowledge?: boolean;
          arrows?: boolean;
        } | null;
        setIncludeKnowledge(prefs?.include_knowledge !== false);
        setArrows(prefs?.arrows !== false);
        setHistory(restoreHistory(prefs?.history, INITIAL_FEN));
        ready(true);
      })
      .catch((e) => {
        if (live) {
          fail(errorMessage(e));
          ready(true);
        }
      });
    return () => {
      live = false;
    };
  }, [account]);
  useEffect(() => {
    let live = true;
    const listener = listen("knowledge-updated", () => {
      void listDocuments()
        .then((docs) => {
          if (live) {
            setDocuments(docs);
            refresh();
          }
        })
        .catch((e) => {
          if (live) fail(errorMessage(e));
        });
    });
    return () => {
      live = false;
      void listener.then((off) => off());
    };
  }, []);
  useEffect(() => {
    if (!hydrated || (!openPositionRequest && !line)) return;
    setAllPaths(grouped);
    navigate(
      openPositionRequest
        ? {
            initialFen: openPositionRequest.initial_fen,
            line: openPositionRequest.path_uci,
            positionKey: openPositionRequest.position_key,
          }
        : {
            initialFen: INITIAL_FEN,
            line: line ?? [],
            positionKey: position_key,
          },
    );
    onPositionRequestHandled?.();
  }, [hydrated, external]);
  useEffect(() => {
    if (!hydrated || openPositionRequest || line) return;
    const state = { history, include_knowledge: includeKnowledge, arrows };
    saved.current = state;
    const timer = setTimeout(
      () =>
        void saveGraphState(account, state).catch((e) => fail(errorMessage(e))),
      300,
    );
    return () => clearTimeout(timer);
  }, [hydrated, history, account, includeKnowledge, arrows, external]);
  useEffect(
    () => () => {
      if (saved.current)
        void saveGraphState(account, saved.current).catch(() => {});
    },
    [account],
  );
  useEffect(() => {
    if (!hydrated || openPositionRequest || line) return;
    let live = true;
    wait(true);
    graphQuery({
      filter: scope,
      initial_fen: route.initialFen,
      line: route.line,
      position_key: route.positionKey,
      depth: 1,
      top_k: 1,
      max_nodes: 2,
      repertoire_ids: attached,
      include_knowledge: includeKnowledge,
      all_paths: allPaths,
      preview_limit: 30,
      preview_top_k: 3,
    })
      .then((next) => {
        if (!live) return;
        if (next.path_nodes.length) session.loadReplay(next.path_nodes);
        else session.loadFen(next.selected_fen);
        applied.current = contextKey;
        setProjection(next);
        paint();
        fail("");
      })
      .catch((e) => {
        if (live) fail(errorMessage(e));
      })
      .finally(() => {
        if (live) wait(false);
      });
    return () => {
      live = false;
    };
  }, [hydrated, contextKey, generation, revision, external, session]);
  useEffect(() => {
    session.orientation = side;
    paint();
  }, [side, account, session]);
  const ordered = useMemo(
    () =>
      [...(projection?.continuations ?? [])].sort(
        (a, b) =>
          b.games - a.games ||
          b.prepared.length - a.prepared.length ||
          (b.knowledge_count ?? 0) - (a.knowledge_count ?? 0) ||
          a.uci.localeCompare(b.uci),
      ),
    [projection],
  );
  return {
    history,
    route,
    routeKey,
    scope,
    navigate,
    ordered,
    projection,
    pending: pending || !!line || !!openPositionRequest,
    session,
    painted,
    paint,
    loading,
    error,
    refresh,
    hydrated,
    includeKnowledge,
    setIncludeKnowledge,
    arrows,
    setArrows,
    allPaths,
    setAllPaths,
  };
}
