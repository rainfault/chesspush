import { useEffect, useRef, useState, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { errorMessage } from "../api";
import { sourceFor, type Target } from "../practice/api";
import {
  KnowledgeRepertoireActions,
  type SourceGameTarget,
} from "./KnowledgeRepertoireActions";
import type { RepertoireTarget } from "./Repertoire";
import {
  deleteKnowledge,
  exportKnowledgeFile,
  importKnowledgeFile,
  navigateDocument,
} from "./api";
import type {
  DocumentPosition,
  DocumentNavigation,
  KnowledgeLink,
} from "./types";
import { library, loadStudy, saveStudy } from "./study/api";
import type { Entry, Note } from "./study/material";
import { Active, type Position } from "./study/Board";
import { clearRecovery, writeRecovery } from "./study/recovery";
import { Studio } from "./study/Studio";
import type { Colors } from "./study/Tags";
import { Icon, Modal, Tool } from "./study/ui";

export interface KnowledgeTarget {
  expectedRevision?: number;
  documentId?: string;
  chapterId?: string;
  nodeId?: string;
  initialFen?: string;
  initialLinks?: KnowledgeLink[];
  mode?: "create" | "import" | "list";
  requestId?: number;
}
interface Props {
  onPractice?: (target: Target) => void;
  active: boolean;
  initialTarget?: KnowledgeTarget;
  onOpenGraph: (position: DocumentPosition) => void;
  onOpenRepertoire?: (target: RepertoireTarget) => void;
  onOpenSourceGame?: (target: SourceGameTarget) => void;
}

export function Knowledge(props: Props) {
  const { active } = props;
  const [entries, store] = useState<Entry[]>([]);
  const [colors, palette] = useState<Colors>(new Map());
  const [item, select] = useState<Note | null>(null);
  const [busy, wait] = useState(false);
  const [ready, loaded] = useState(false);
  const [target, setTarget] = useState<KnowledgeTarget>();
  const [error, warn] = useState("");
  const locked = useRef(false);
  const sequence = useRef(0);
  const selected = useRef<Note | null>(null);
  const pending = useRef(new Set<Note>());
  const [writing, mark] = useState(false);
  const autosaving = useRef<Promise<void> | null>(null);
  const saving = useRef<Note | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [closing, setClosing] = useState(false);

  async function refresh(id?: string) {
    if (!isTauri()) {
      loaded(true);
      return;
    }
    const request = ++sequence.current;
    const { entries, colors } = await library();
    if (request !== sequence.current) return;
    const current = selected.current;
    const entry =
      entries.find((n) => n.id === (id ?? current?.id)) ?? entries[0];
    const next = !entry
      ? null
      : current?.id === entry.id &&
          (current.revision === entry.revision ||
            pending.current.has(current) ||
            saving.current === current)
        ? Object.assign(current, {
            related: entry.related,
          })
        : await loadStudy(entry);
    if (request !== sequence.current) return;
    store(entries);
    palette(colors);
    loaded(true);
    selected.current = next;
    select(next);
  }
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    wait(true);
    warn("");
    try {
      await flush();
      await action();
    } catch (e) {
      warn(errorMessage(e));
    } finally {
      locked.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const reload = () => {
      if (!disposed && !locked.current && !autosaving.current)
        void refresh().catch((e) => warn(errorMessage(e)));
    };
    void flush()
      .then(() => refresh())
      .then(() => {
        if (!disposed) setTarget(props.initialTarget);
      })
      .catch((e) => warn(errorMessage(e)));
    const stop = isTauri() ? listen("knowledge-updated", reload) : undefined;
    return () => {
      disposed = true;
      void stop?.then((fn) => fn());
    };
  }, [active, props.initialTarget]);

  // Keep the last edits available to the existing draft recovery dialog if the
  // window closes before SQLite acknowledges the new revision.
  useEffect(() => {
    function backup() {
      const dirty = new Set(pending.current);
      if (saving.current) dirty.add(saving.current);
      for (const draft of dirty) {
        writeRecovery({
          draft,
          cursor: {},
          related: draft.related,
          colors: [],
        });
      }
    }
    const stop = isTauri()
      ? listen("study-flush", async () => {
          setClosing(true);
          try {
            await flush();
          } catch {
            backup();
          } finally {
            await emit("study-flushed");
          }
        })
      : undefined;
    window.addEventListener("pagehide", backup);
    return () => {
      window.removeEventListener("pagehide", backup);
      void stop?.then((fn) => fn());
    };
  }, []);

  // Text input and batches of evaluations share one queue with direct board
  // edits. Navigation and explicit saves wait for the latest revision.
  function flush(): Promise<void> {
    clearTimeout(timer.current);
    if (autosaving.current) return autosaving.current;
    if (!pending.current.size) return Promise.resolve();
    const drain = async () => {
      while (pending.current.size) {
        const next = pending.current.values().next().value!;
        saving.current = next;
        pending.current.delete(next);
        try {
          const result = await saveStudy(next);
          next.revision = result.revision;
          next.updated_at_ms = result.updated_at_ms;
          store((rows) =>
            rows.map((row) =>
              row.id === next.id
                ? {
                    ...row,
                    revision: result.revision,
                    metadata: {
                      type: next.metadata.type,
                      tags: next.metadata.tags,
                    },
                  }
                : row,
            ),
          );
        } catch (e) {
          pending.current.add(next);
          throw e;
        } finally {
          saving.current = null;
        }
      }
    };
    autosaving.current = drain().finally(() => {
      autosaving.current = null;
      mark(false);
    });
    return autosaving.current;
  }
  function annotate(n: Note, defer = false) {
    if (pending.current.has(n) && !autosaving.current) warn("");
    pending.current.add(n);
    mark(true);
    clearTimeout(timer.current);
    const commit = () => void flush().catch((e) => warn(errorMessage(e)));
    if (defer) timer.current = window.setTimeout(commit, 350);
    else commit();
  }
  async function choose(entry: Entry) {
    const request = ++sequence.current;
    const doc = await loadStudy(entry);
    if (request !== sequence.current) return;
    selected.current = doc;
    select(doc);
  }
  function importFiles() {
    void run(async () => {
      const paths = await open({
        title: "Добавить знания из PGN",
        multiple: true,
        filters: [{ name: "PGN", extensions: ["pgn"] }],
      });
      if (!paths) return;
      const ids: string[] = [],
        failures: string[] = [];
      for (const path of Array.isArray(paths) ? paths : [paths]) {
        try {
          ids.push((await importKnowledgeFile(path)).id);
        } catch (e) {
          failures.push(errorMessage(e));
        }
      }
      await refresh(ids[0]);
      if (failures.length) warn(failures.join("\n"));
    });
  }
  return (
    <Active.Provider value={active && !closing}>
      {error && (
        <div role="alert" className="notice line">
          <span className="grow">{error}</span>
          <button
            onClick={() => {
              warn("");
              const n = pending.current.values().next().value;
              if (n) void annotate(n);
              else void run(() => refresh());
            }}
          >
            Повторить
          </button>
          <Tool icon="close" label="Закрыть ошибку" onClick={() => warn("")} />
        </div>
      )}
      {ready ? (
        <Studio
          active={active && !closing}
          notes={entries}
          item={item}
          colors={colors}
          target={target}
          choose={choose}
          refresh={refresh}
          run={run}
          busy={busy || closing}
          writing={writing}
          error={error}
          importFiles={importFiles}
          warn={warn}
          annotate={annotate}
          actions={(pos, close, controls) =>
            item && (
              <Actions
                {...props}
                item={item}
                pos={pos}
                controls={controls}
                close={close}
                busy={busy || writing}
                run={run}
                refresh={refresh}
                importFiles={importFiles}
              />
            )
          }
        />
      ) : (
        active && !error && <div role="status">Загрузка знаний…</div>
      )}
    </Active.Provider>
  );
}

function Actions({
  item,
  pos,
  controls,
  close,
  busy,
  run,
  refresh,
  importFiles,
  onOpenGraph,
  onPractice,
  onOpenSourceGame,
  onOpenRepertoire,
}: Props & {
  item: Note;
  controls: ReactNode;
  pos: Position | null;
  close: () => void;
  busy: boolean;
  run: (task: () => Promise<void>) => void;
  refresh: () => Promise<void>;
  importFiles: () => void;
}) {
  const [removing, remove] = useState(false);
  const [navigation, set] = useState<DocumentNavigation | null>(null);
  const [error, warn] = useState("");
  useEffect(() => {
    if (!pos) return;
    let stale = false;
    void navigateDocument(item.id, pos.c.id, pos.node.id, item.revision)
      .then((value) => {
        if (!stale) set(value);
      })
      .catch((e) => {
        if (!stale) warn(errorMessage(e));
      });
    return () => {
      stale = true;
    };
  }, [item.id, item.revision, pos?.c.id, pos?.node.id]);
  return (
    <Modal title={removing ? "Удалить знание?" : "Действия"} close={close}>
      {removing ? (
        <>
          <p>{item.title}</p>
          {!!(item.metadata.repertoire_attachment as { active?: boolean })
            ?.active && <p>Знание также будет убрано из репертуара.</p>}
          <div className="line end">
            <button onClick={close}>Отмена</button>
            <button
              className="red"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  close();
                  await deleteKnowledge(item.id, item.revision);
                  clearRecovery(item);
                  await refresh();
                })
              }
            >
              Удалить
            </button>
          </div>
        </>
      ) : (
        <div className="study-actions">
          {error && <div role="alert">{error}</div>}
          {controls}
          {pos && (
            <>
              <button
                disabled={busy || !navigation}
                onClick={() => {
                  close();
                  onOpenGraph(navigation!);
                }}
              >
                Показать в графе
              </button>
              {onPractice && (
                <button
                  disabled={busy || !navigation}
                  onClick={() => {
                    close();
                    onPractice({
                      exercises: [
                        { source: sourceFor(navigation!), mode: "calculation" },
                      ],
                    });
                  }}
                >
                  Расчёт
                </button>
              )}
              <KnowledgeRepertoireActions
                actions={{
                  document: item,
                  navigation,
                  busy: busy || !navigation,
                  commit: (action) =>
                    run(async () => {
                      if (!navigation) return;
                      close();
                      const updated = await action(item, navigation);
                      if (updated) await refresh();
                    }),
                }}
                onOpenRepertoire={onOpenRepertoire}
                onOpenSourceGame={onOpenSourceGame}
              />
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    close();
                    const path = await save({
                      title: "Сохранить знание",
                      defaultPath: `${item.title.replace(/[<>:"/\\|?*]+/g, "_")}.pgn`,
                      filters: [{ name: "PGN", extensions: ["pgn"] }],
                    });
                    if (path)
                      await exportKnowledgeFile(item.id, path, item.revision);
                  })
                }
              >
                Экспорт PGN
              </button>
            </>
          )}
          <button
            disabled={busy}
            onClick={() => {
              close();
              importFiles();
            }}
          >
            <Icon name="folder" />
            Добавить PGN
          </button>
          <button disabled={busy} className="red" onClick={() => remove(true)}>
            <Icon name="bin" />
            Удалить знание
          </button>
        </div>
      )}
    </Modal>
  );
}
