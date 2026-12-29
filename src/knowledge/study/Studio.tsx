import { useEffect, useRef, useState, useReducer, type ReactNode } from "react";
import { moveLabel } from "../navigation";
import type { KnowledgeTarget } from "../Knowledge";
import { clearRecovery } from "./recovery";
import { saveStudy, prepareChapters } from "./api";
import {
  step,
  to,
  position,
  useArrows,
  type Cursor,
  type Position,
} from "./Board";
import { Editor, Import, Relations } from "./Editor";
import { Tag, TagColors, type Colors } from "./Tags";
import {
  appendChapters,
  type Entry,
  type LibraryEntry,
  type Example,
  norm,
  note,
  type Note,
} from "./material";
import { Icon, Action, Glyph } from "./ui";
import "./study.css";
import "./analysis.css";
import { ChapterSettings } from "./Details";
import { Study } from "./Study";
import type { Preview } from "./Analysis";
import "./layout.css";
import { Heading, initialFilters, Library, type LibraryPlace } from "./Library";

type Jump = { pos: Position | null; set: (c: Cursor) => void };
function Text({ value, jump }: { value: string; jump: Jump }) {
  const current = jump.pos;
  // Only link unambiguous SAN references in this chapter.
  const steps = current ? [...current.index.values()].map((v) => v.node) : [];
  return (
    <>
      {value
        .split(/\n\n+/)
        .filter(Boolean)
        .map((part, i) => (
          <p key={i}>
            {!current
              ? part
              : part
                  .split(
                    /(\d+[.…](?:O-O(?:-O)?|[KQRBN]?[a-h1-8]?x?[a-h]\d)[+#]?)/g,
                  )
                  .map((s, k) => {
                    if (k % 2 === 0) return s;
                    const dest = steps.filter(
                      (n) => moveLabel(n).replace(" ", "") === s,
                    );
                    return dest.length === 1 ? (
                      <button
                        className="reference"
                        aria-pressed={dest[0] === current.node}
                        key={k}
                        onClick={() =>
                          jump.set({ chapter: current.c.id, node: dest[0].id })
                        }
                      >
                        {s}
                      </button>
                    ) : (
                      s
                    );
                  })}
          </p>
        ))}
    </>
  );
}

export function Studio({
  active,
  notes,
  colors,
  item,
  target,
  choose: load,
  refresh,
  run,
  busy,
  writing,
  error,
  warn,
  importFiles,
  annotate,
  actions,
}: {
  active: boolean;
  notes: LibraryEntry[];
  colors: Colors;
  item: Note | null;
  target?: KnowledgeTarget;
  choose: (entry: Entry) => Promise<void>;
  refresh: (id?: string | null) => Promise<void>;
  run: (task: () => Promise<void>) => void;
  busy: boolean;
  writing: boolean;
  error: string;
  warn: (error: string) => void;
  importFiles: () => void;
  annotate: (item: Note, defer?: boolean) => void;
  actions: (
    pos: Position | null,
    close: () => void,
    controls: ReactNode,
  ) => ReactNode;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const restore = useRef<LibraryPlace>({ top: 0 });
  const [drawer, reveal] = useState(false);
  const [history, record] = useState<string[]>([]);
  const [dialog, open] = useState("");
  const [editing, edit] = useState<Note>();
  const [importMode, importing] = useState(false);
  const [marking, setMarking] = useState(false);
  const [chapter, configure] = useState<Example>();
  const [playing, play] = useState(false);
  const [immersive, expand] = useState(false);
  const [analysis, showAnalysis] = useState(true);
  const [, update] = useReducer((n) => n + 1, 0);
  const cursors = useRef(new Map<string, Cursor>());
  const lastChapter = useRef(new Map<string, string>());
  const orientation = useRef(new Map<string, boolean>());
  const id = item?.id ?? "";
  const where = lastChapter.current.get(id) ?? item?.chapters[0]?.id;
  const cursor = where
    ? (cursors.current.get(where) ?? { chapter: where })
    : {};
  const pos = item ? position(item, cursor) : null;
  const [preview, setPreview] = useState<Preview | null>(null);
  const flipped = orientation.current.get(id) ?? item?.side === "black";
  const index = pos ? pos.note.chapters.indexOf(pos.c) : -1;

  const close = () => open("");
  function remember(id: string, cursor: Cursor) {
    if (cursor.chapter) {
      cursors.current.set(cursor.chapter, cursor);
      lastChapter.current.set(id, cursor.chapter);
    }
  }
  const set = (cursor: Cursor) => {
    remember(id, cursor);
    update();
  };
  function change(defer = false) {
    if (item) annotate(item, defer);
    update();
  }
  function go(ch: Example) {
    play(false);
    set(cursors.current.get(ch.id) ?? to(ch));
    reveal(false);
  }
  function choose(n: Entry, trail: string[], chapterId?: string) {
    run(async () => {
      await load(n);
      if (chapterId) lastChapter.current.set(n.id, chapterId);
      record(trail);
    });
  }
  function apply(next: typeof initialFilters) {
    restore.current = { top: 0 };
    setFilters(next);
  }
  function library(tag?: string, search = false) {
    run(async () => {
      await refresh(null);
      if (tag)
        apply({
          ...initialFilters,
          tags: { ...initialFilters.tags, tags: [tag] },
        });
      if (search) requestAnimationFrame(focusSearch);
    });
  }
  function focusSearch() {
    document
      .querySelector<HTMLInputElement>(".knowledge-studio .book-filters input")
      ?.select();
  }
  const previous = notes.find((n) => n.id === history.at(-1));
  function back() {
    if (previous) choose(previous, history.slice(0, -1));
    else library();
  }
  function newNote() {
    run(async () => edit(note()));
    close();
  }
  function editNote() {
    close();
    play(false);
    if (item) run(async () => edit(item));
  }
  function add() {
    open("add");
  }
  function zoom() {
    expand(!immersive);
    close();
    reveal(false);
  }
  useArrows(pos, set, !busy && !editing && !chapter && !dialog);
  useEffect(() => {
    play(false);
    reveal(false);
    expand(false);
    setPreview(null);
    configure(undefined);
    if (!id) record([]);
  }, [id]);
  useEffect(() => {
    document
      .querySelector(".knowledge-studio .chapter-row[data-current=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [pos?.c.id, drawer, index]);
  useEffect(() => {
    if (!active || !playing || !pos || editing || chapter || dialog) return;
    if (!pos.node.children.length) {
      play(false);
      return;
    }
    const timer = setTimeout(() => set(step(pos, 1)), 1050);
    return () => clearTimeout(timer);
  }, [active, playing, pos?.node.id, editing, chapter, dialog]);
  useEffect(() => {
    if (!active || busy) return;
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        document.querySelector("dialog[open],:popover-open")
      )
        return;
      const field = (e.target as HTMLElement).closest("input,textarea,select");
      if (e.key === "Escape" && item) {
        if (drawer) reveal(false);
        else if (playing) play(false);
        else if (immersive) expand(false);
        else if (!field) back();
      }
      if (
        (e.key === "/" && !field) ||
        ((e.metaKey || e.ctrlKey) && e.code === "KeyK")
      ) {
        e.preventDefault();
        if (item) library(undefined, true);
        else focusSearch();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const opened = useRef<KnowledgeTarget | undefined>(undefined);
  useEffect(() => {
    if (!active || !target || opened.current === target || busy) return;
    if (editing) {
      warn("Сохраните знание или отмените редактирование перед переходом.");
      return;
    }
    opened.current = target;
    play(false);
    close();
    record([]);
    reveal(false);
    configure(undefined);
    if (
      target.mode === "list" ||
      (!target.documentId && !target.initialFen && !target.mode)
    ) {
      if (item) library();
      return;
    }
    run(async () => {
      if (target.documentId) {
        const n = notes.find((x) => x.id === target.documentId);
        if (
          !n ||
          (target.expectedRevision != null &&
            n.revision !== target.expectedRevision)
        )
          throw Error("Знание изменено или удалено. Обновите библиотеку.");
        await load(n);
        if (target.chapterId)
          remember(n.id, { chapter: target.chapterId, node: target.nodeId });
        update();
      } else {
        const draft = note();
        if (target.initialFen) {
          draft.chapters = await prepareChapters(
            undefined,
            target.initialFen,
            target.initialLinks,
          );
          draft.metadata.type = "Позиция";
        }
        importing(target.mode === "import");
        edit(draft);
      }
    });
  }, [active, target, busy, notes, editing]);
  useEffect(() => {
    if (
      !item ||
      !where ||
      (pos?.c.id === where && (!cursor.node || pos.index.has(cursor.node)))
    )
      return;
    lastChapter.current.delete(id);
    cursors.current.delete(where);
    warn("Сохранённая позиция недоступна в этой версии знания.");
    update();
  }, [item, where, cursor.node]);
  function cancel() {
    edit(undefined);
    importing(false);
    warn("");
  }
  const editor = editing && (
    <Editor
      initial={editing}
      notes={notes}
      known={Array.from(
        new Map(
          notes.flatMap((n) => n.metadata.tags).map((t) => [norm(t), t]),
        ).values(),
      ).sort((a, b) => a.localeCompare(b, "ru"))}
      cursor={editing.id === id ? cursor : {}}
      busy={busy}
      error={error}
      importMode={importMode}
      cancel={cancel}
      save={(n, at, related, palette, original) =>
        run(async () => {
          const saved = await saveStudy(n, related, palette, original);
          clearRecovery(n);
          if (!n.revision) {
            record([]);
            apply(initialFilters);
          }
          if (item?.side !== n.side) orientation.current.delete(saved.id);
          remember(saved.id, at);
          reveal(false);
          cancel();
          await refresh(saved.id);
        })
      }
    />
  );
  if (!item)
    return (
      <TagColors.Provider value={colors}>
        <Library
          active={active}
          notes={notes}
          filters={filters}
          apply={apply}
          restore={restore.current}
          open={(n, chapterId) => choose(n, [], chapterId)}
          busy={busy}
          importFiles={importFiles}
          create={newNote}
        />
        {editor}
      </TagColors.Provider>
    );
  const { metadata, chapters } = item;
  const backButton = (
    <button
      className="back"
      onClick={back}
      title={previous?.title ?? "Библиотека знаний"}
    >
      <Icon name="back" size={20} />
      Назад
    </button>
  );
  const menu = (
    <Action
      name="Hamburger"
      label="Действия"
      disabled={marking}
      onClick={() => run(async () => open("actions"))}
    />
  );
  return (
    <TagColors.Provider value={colors}>
      <main
        aria-busy={busy || writing}
        inert={busy && dialog !== "actions"}
        className={
          "study-page reader" +
          (!pos ? " text-page" : "") +
          (immersive ? " immersive" : "")
        }
      >
        {pos && (
          <div className="compact-top">
            {backButton}
            <button onClick={() => reveal(true)}>
              <span className="truncate">{item.title}</span>
              <Icon name="down" size={15} />
            </button>
            {menu}
          </div>
        )}
        {drawer && (
          <button
            className="scrim"
            aria-label="Закрыть панель"
            onClick={() => reveal(false)}
          />
        )}
        <aside className={"rail column" + (drawer ? " open" : "")}>
          <article
            key={id}
            className="reader-paper paper column"
            aria-label="Знание"
          >
            <div className="reader-tools line">
              {drawer ? (
                <button className="back" onClick={() => reveal(false)}>
                  <Icon name="back" />К доске
                </button>
              ) : (
                backButton
              )}
              <Action
                name="Pencil"
                label="Изменить знание"
                disabled={busy || marking}
                onClick={editNote}
              />
              {menu}
            </div>
            <div className="reader-body scroll">
              <Heading item={item} count={chapters.length} />
              {!!metadata.tags.length && (
                <div className="book-tags">
                  {metadata.tags.map((t) => (
                    <Tag key={t} name={t} onClick={() => library(t)} />
                  ))}
                </div>
              )}
              {pos && (
                <section className="book-chapters" aria-label="Главы">
                  <div className="chapter-title line">
                    <h2 className="grow">Главы</h2>
                    <Action
                      name="JumpPrev"
                      label="Предыдущая глава"
                      disabled={!index}
                      onClick={() => go(chapters[index - 1])}
                    />
                    <Action
                      name={playing ? "Pause" : "PlayTriangle"}
                      label={playing ? "Остановить показ" : "Автопоказ ходов"}
                      disabled={!pos.c.root.children.length}
                      onClick={() => {
                        if (!playing && !pos.node.children.length)
                          set(to(pos.c, pos.c.root));
                        play(!playing);
                      }}
                    />
                    <Action
                      name="JumpNext"
                      label="Следующая глава"
                      disabled={index === chapters.length - 1}
                      onClick={() => go(chapters[index + 1])}
                    />
                    <Action
                      name="PlusButton"
                      label="Добавить новую главу"
                      onClick={add}
                    />
                  </div>
                  <div className="chapter-lines chapters scroll">
                    {chapters.map((ch, i) => (
                      <div
                        className="chapter-row"
                        key={ch.id}
                        data-current={pos.c.id === ch.id}
                      >
                        <button
                          aria-pressed={pos.c.id === ch.id}
                          title={ch.title}
                          onClick={() => go(ch)}
                        >
                          <b>{i + 1}</b>
                          <span className="grow truncate">{ch.title}</span>
                          {ch.headers.Result && ch.headers.Result !== "*" && (
                            <span className="result">{ch.headers.Result}</span>
                          )}
                        </button>
                        <Action
                          name="Gear"
                          label={`Настройки главы: ${ch.title}`}
                          onClick={() => configure(ch)}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <div className="prose">
                <Text
                  value={metadata.text}
                  jump={{
                    pos,
                    set: (cursor) => {
                      set(cursor);
                      reveal(false);
                    },
                  }}
                />
                <div className="connections">
                  <Relations
                    notes={notes.filter((n) => n.id !== id)}
                    selected={item.related}
                    disabled={busy || marking}
                    change={(ids) =>
                      run(async () => {
                        const saved = await saveStudy(item, ids);
                        Object.assign(item, saved, { related: ids });
                        await refresh();
                      })
                    }
                    follow={(n) => choose(n, [...history, id])}
                  />
                </div>
                {!pos && (
                  <button className="add-line" onClick={add}>
                    <Glyph name="PlusButton" />
                    Добавить новую главу
                  </button>
                )}
              </div>
            </div>
          </article>
        </aside>
        {pos && (
          <Study
            key={id}
            pos={pos}
            set={set}
            update={change}
            marking={marking}
            onMarking={setMarking}
            go={go}
            zoom={zoom}
            immersive={immersive}
            flipped={flipped}
            flip={() => {
              orientation.current.set(id, !flipped);
              update();
            }}
            preview={preview}
            setPreview={setPreview}
            analysis={analysis}
            showAnalysis={showAnalysis}
            pause={() => play(false)}
            settings={() => configure(pos.c)}
          />
        )}
      </main>
      {editor}
      {dialog === "actions" &&
        actions(
          pos,
          close,
          <>
            <Action name="Pencil" label="Изменить знание" onClick={editNote}>
              Изменить знание
            </Action>
            <Action
              name="StudyBoard"
              label="Добавить новую главу"
              onClick={add}
            >
              Добавить новую главу
            </Action>
            <Action name="PlusButton" label="Создать знание" onClick={newNote}>
              Создать знание
            </Action>
            {chapters.length > 2 && (
              <>
                <Action
                  name="JumpFirst"
                  label="Первая глава"
                  disabled={!index}
                  onClick={() => {
                    close();
                    go(chapters[0]);
                  }}
                >
                  Первая глава
                </Action>
                <Action
                  name="JumpLast"
                  label="Последняя глава"
                  disabled={index === chapters.length - 1}
                  onClick={() => {
                    close();
                    go(chapters.at(-1)!);
                  }}
                >
                  Последняя глава
                </Action>
              </>
            )}
            <Action name="Expand" label="Режим студии" onClick={zoom}>
              {immersive ? "Показать навигацию" : "Скрыть навигацию"}
            </Action>
          </>,
        )}
      {dialog === "add" && (
        <Import
          mode="FEN"
          close={close}
          add={(chapters) => {
            appendChapters(item, chapters);
            go(chapters[0]);
            change();
            close();
          }}
        />
      )}
      {chapter && item.chapters.includes(chapter) && (
        <ChapterSettings
          item={item}
          chapter={chapter}
          update={change}
          close={() => configure(undefined)}
          remove={() => {
            item.chapters.splice(item.chapters.indexOf(chapter), 1);
            change();
            cursors.current.delete(chapter.id);
            if (chapter.id === pos?.c.id) {
              lastChapter.current.delete(id);
              play(false);
              reveal(false);
              if (item.chapters.length) go(item.chapters[0]);
            }
            configure(undefined);
          }}
        />
      )}
    </TagColors.Provider>
  );
}
