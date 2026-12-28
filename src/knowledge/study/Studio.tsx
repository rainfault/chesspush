import { useEffect, useRef, useState, useReducer, type ReactNode } from "react";
import { moveLabel } from "../navigation";
import type { KnowledgeTarget } from "../Knowledge";
import { clearRecovery } from "./recovery";
import { errorMessage } from "../../api";
import { searchStudies, saveStudy, prepareChapters } from "./api";
import {
  step,
  to,
  position,
  useArrows,
  type Cursor,
  type Position,
} from "./Board";
import { Editor, Import, Relations } from "./Editor";
import { Tag, TagStrip, TagColors, type Colors } from "./Tags";
import {
  anyTags,
  appendChapters,
  kinds,
  selectedNotes,
  type Entry,
  type Example,
  norm,
  note,
  type Note,
} from "./material";
import { Icon, kindIcon, Modal, TagPicker, tagName, Action, Glyph } from "./ui";
import "./study.css";
import "./analysis.css";
import { ChapterSettings } from "./Details";
import { Study } from "./Study";
import type { Preview } from "./Analysis";
import "./layout.css";
function Results({
  items,
  selected,
  visible,
  choose,
}: {
  items: Entry[];
  selected: string;
  visible: boolean;
  choose: (n: Entry) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [count, extend] = useState(100);
  const shown = Math.max(count, items.findIndex((n) => n.id === selected) + 1);
  useEffect(() => {
    if (visible)
      ref.current
        ?.querySelector("[aria-current]")
        ?.scrollIntoView({ block: "nearest" });
  }, [selected, visible]);
  return (
    <div
      ref={ref}
      className="results scroll"
      aria-label="Список знаний"
      onScroll={(e) => {
        const el = e.currentTarget;
        if (
          el.scrollTop + el.clientHeight > el.scrollHeight - 120 &&
          shown < items.length
        )
          extend(shown + 100);
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const current = e.target as HTMLButtonElement;
        if (current.tagName !== "BUTTON") return;
        e.preventDefault();
        const next =
          e.key === "ArrowDown"
            ? current.nextElementSibling
            : current.previousElementSibling;
        if (next instanceof HTMLButtonElement) next.focus();
        else if (e.key === "ArrowUp")
          document
            .querySelector<HTMLInputElement>(
              ".knowledge-studio .searchbox input",
            )
            ?.focus();
        else if (shown < items.length) extend(shown + 100);
      }}
    >
      {!items.length && <div className="empty">Ничего не найдено</div>}
      {items.slice(0, shown).map((n) => (
        <button
          key={n.id}
          aria-current={n.id === selected ? "true" : undefined}
          onClick={() => choose(n)}
          title={n.title}
        >
          <Icon name={kindIcon[n.metadata.type]} />
          <span>
            <strong>{n.title}</strong>
            {n.metadata.tags.length ? (
              <TagStrip tags={n.metadata.tags} />
            ) : (
              <span className="truncate">{n.metadata.type}</span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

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

function countChapters(n: number) {
  const form = new Intl.PluralRules("ru").select(n);
  return `${n} ${form === "one" ? "глава" : form === "few" ? "главы" : "глав"}`;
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
  notes: Entry[];
  colors: Colors;
  item: Note | null;
  target?: KnowledgeTarget;
  choose: (entry: Entry) => Promise<void>;
  refresh: (id?: string) => Promise<void>;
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
  const [library, browse] = useState(false);
  const [drawer, reveal] = useState(false);
  const [query, search] = useState("");
  const [kind, limit] = useState("");
  const [tags, filter] = useState(anyTags);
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
  const input = useRef<HTMLInputElement>(null);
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

  const known = Array.from(
    new Map(
      notes.flatMap((n) => n.metadata.tags).map((t) => [norm(t), t]),
    ).values(),
  ).sort((a, b) => a.localeCompare(b, "ru"));
  const [found, matches] = useState<{ query: string; ids: Set<string> }>();
  const term = query.trim();
  useEffect(() => {
    if (!term) return;
    let stale = false;
    const timer = setTimeout(
      () =>
        void searchStudies(term)
          .then((ids) => {
            if (!stale) matches({ query: term, ids: new Set(ids) });
          })
          .catch((e) => {
            if (!stale) warn(errorMessage(e));
          }),
      100,
    );
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term, notes]);
  const searching = !!term && found?.query !== term;
  const hits = term ? found?.ids : undefined;
  const results = selectedNotes(notes, tags, hits, kind);
  const filtered = !!(query || kind || tags.tags.length || tags.noTags);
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
    browse(false);
  }
  function choose(n: Entry, trail: string[] = []) {
    run(async () => {
      if (n.id !== id) await load(n);
      record(trail);
      play(false);
      reveal(false);
      browse(false);
    });
  }
  function reset() {
    search("");
    limit("");
    filter(anyTags);
  }
  function find() {
    browse(true);
    reveal(matchMedia("(width < 776px)").matches);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }
  function newNote() {
    run(async () => edit(note()));
    close();
  }
  function editNote() {
    close();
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
    document
      .querySelector(".knowledge-studio .chapter-row[data-current=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [pos?.c.id, library, drawer, index]);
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
    if (!active || !item) return;
    function key(e: KeyboardEvent) {
      if (document.querySelector("dialog[open],:popover-open")) return;
      if (e.key === "Escape") {
        if (library && pos) {
          e.preventDefault();
          browse(false);
        } else if (drawer) {
          reveal(false);
          browse(false);
        } else if (playing) play(false);
        else expand(false);
      }
      if (
        (e.key === "/" &&
          !(e.target as HTMLElement).closest("input,textarea,select")) ||
        ((e.metaKey || e.ctrlKey) && e.code === "KeyK")
      ) {
        e.preventDefault();
        find();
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
      find();
      return;
    }
    run(async () => {
      browse(false);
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
      known={known}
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
            reset();
          }
          if (item?.side !== n.side) orientation.current.delete(saved.id);
          remember(saved.id, at);
          browse(false);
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
        <main className="library-start">
          <h1>Знаний нет</h1>
          <button disabled={busy} onClick={importFiles}>
            <Icon name="folder" />
            Добавить PGN
          </button>
          <button className="primary" disabled={busy} onClick={newNote}>
            <Icon name="plus" />
            Создать знание
          </button>
        </main>
        {editor}
      </TagColors.Provider>
    );
  const previous = notes.find((n) => n.id === history.at(-1));
  const article = (
    <article key={id} className="paper knowledge column" aria-label="Знание">
      <div className="byline">
        {previous && (
          <Action
            name="Back"
            label="Вернуться к предыдущему знанию"
            onClick={() => choose(previous, history.slice(0, -1))}
          />
        )}
        <span className="grow">{item.metadata.type}</span>
        <Action
          name="Pencil"
          label="Изменить знание"
          disabled={busy || marking}
          onClick={editNote}
        />
      </div>
      <div className="prose scroll">
        <h1>{item.title}</h1>
        {!!item.metadata.tags.length && (
          <div className="line wrap tags">
            {item.metadata.tags.map((t) => (
              <Tag
                key={t}
                name={t}
                onClick={() => {
                  reset();
                  filter({ ...anyTags, tags: [t] });
                  find();
                }}
              />
            ))}
          </div>
        )}
        <Text
          value={item.metadata.text}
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
    </article>
  );

  return (
    <TagColors.Provider value={colors}>
      <main
        aria-busy={busy || writing}
        inert={busy && dialog !== "actions"}
        className={
          "study-page" +
          (!pos ? " text-page" : "") +
          (immersive ? " immersive" : "")
        }
      >
        <div className="compact-top">
          <Action
            name="Hamburger"
            label="Главы и знания"
            onClick={() => reveal(!drawer)}
          />
          <button className="truncate" onClick={() => reveal(!drawer)}>
            {item.title}
          </button>
          <Action name="Search" label="Найти знание" onClick={find} />
        </div>
        {drawer && (
          <button
            className="scrim"
            aria-label="Закрыть панель"
            onClick={() => reveal(false)}
          />
        )}
        <aside className={"rail column" + (drawer ? " open" : "")}>
          <div className="rail-tabs">
            {pos && (
              <button
                className="chapters-tab"
                aria-pressed={!library}
                onClick={() => browse(false)}
              >
                {countChapters(item.chapters.length)}
              </button>
            )}
            <button
              aria-label="Библиотека"
              aria-pressed={library || !pos}
              className="books-tab"
              onClick={find}
            >
              Библиотека{filtered && <b>{results.length}</b>}
            </button>
            <Action name="Search" label="Поиск" onClick={find} />
            <Action
              name="PlusButton"
              label="Создать знание"
              onClick={newNote}
            />
            <Action
              name="Hamburger"
              label="Действия"
              disabled={marking}
              onClick={() => run(async () => open("actions"))}
            />
          </div>
          {library || !pos ? (
            <div className="paper catalogue column">
              <div className="line searchbox">
                <Glyph name="Search" />
                <input
                  ref={input}
                  type="search"
                  aria-label="Поиск знаний"
                  placeholder="Поиск знаний"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !searching && results.length)
                      choose(results[0]);
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      document
                        .querySelector<HTMLButtonElement>(
                          ".knowledge-studio .results button",
                        )
                        ?.focus();
                    }
                  }}
                />
                <span className="muted">{results.length}</span>
              </div>
              <div className="line list-title">
                <button
                  className="filter"
                  title={tagName(tags)}
                  aria-pressed={!!tags.tags.length || tags.noTags}
                  onClick={() => open("tags")}
                >
                  <Glyph name="Tag" />
                  Теги{tags.tags.length ? ` · ${tags.tags.length}` : ""}
                </button>
                <select
                  aria-label="Тип знания"
                  value={kind}
                  onChange={(e) => limit(e.target.value)}
                >
                  <option value="">Все типы</option>
                  {kinds.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                {filtered && (
                  <Action
                    name="Reload"
                    label="Сбросить фильтры"
                    onClick={reset}
                  />
                )}
              </div>
              <Results items={results} selected={id} visible choose={choose} />
            </div>
          ) : (
            <>
              <div className="chapter-paper paper column">
                <div className="scroll grow chapters" aria-label="Главы">
                  {item.chapters.map((ch, i) => (
                    <div
                      key={ch.id}
                      className="chapter-row"
                      data-current={pos.c.id === ch.id}
                    >
                      <button
                        aria-pressed={pos.c.id === ch.id}
                        onClick={() => go(ch)}
                        title={ch.title}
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
                <button className="add-line" onClick={add}>
                  <Glyph name="PlusButton" />
                  Добавить новую главу
                </button>
              </div>
              <div className="chapter-nav">
                <Action
                  label="Первая глава"
                  disabled={!index}
                  onClick={() => go(item.chapters[0])}
                >
                  ↞
                </Action>
                <Action
                  label="Предыдущая глава"
                  disabled={!index}
                  onClick={() => go(item.chapters[index - 1])}
                >
                  ←
                </Action>
                <Action
                  label={playing ? "Остановить показ" : "Автопоказ ходов"}
                  name={playing ? "Pause" : "PlayTriangle"}
                  disabled={!pos.c.root.children.length}
                  onClick={() => {
                    if (!playing && !pos.node.children.length)
                      set(to(pos.c, pos.c.root));
                    play(!playing);
                  }}
                />
                <Action
                  label="Следующая глава"
                  disabled={index === item.chapters.length - 1}
                  onClick={() => go(item.chapters[index + 1])}
                >
                  →
                </Action>
                <Action
                  label="Последняя глава"
                  disabled={index === item.chapters.length - 1}
                  onClick={() => go(item.chapters.at(-1)!)}
                >
                  ↠
                </Action>
              </div>
              {article}
            </>
          )}
        </aside>
        {pos ? (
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
        ) : (
          article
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
            <Action name="Expand" label="Режим студии" onClick={zoom}>
              {immersive ? "Показать навигацию" : "Скрыть навигацию"}
            </Action>
          </>,
        )}
      {dialog === "tags" && (
        <Modal title="Теги" close={close}>
          <TagPicker
            initial={tags}
            notes={notes}
            count={(s) => selectedNotes(notes, s, hits, kind).length}
            apply={(s) => {
              filter(s);
              close();
            }}
          />
        </Modal>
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
              if (item.chapters.length) go(item.chapters[0]);
            }
            configure(undefined);
          }}
        />
      )}
    </TagColors.Provider>
  );
}
