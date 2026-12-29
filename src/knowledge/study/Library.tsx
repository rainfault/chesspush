import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { errorMessage } from "../../api";
import { searchStudies } from "./api";
import { Tag } from "./Tags";
import {
  anyTags,
  kinds,
  selectedNotes,
  norm,
  type Entry,
  type LibraryEntry,
  type Tags,
} from "./material";
import { Icon, Modal, TagPicker, tagName, Action, Glyph } from "./ui";
import "./library.css";

type Filters = { query: string; kind: string; tags: Tags; sort: string };
export const initialFilters: Filters = {
  query: "",
  kind: "",
  tags: anyTags,
  sort: "recent",
};
type OpenNote = (item: LibraryEntry, chapterId?: string) => void;
export type LibraryPlace = { top: number; id?: string; shown?: number };
const batch = 60;
const plural = new Intl.PluralRules("ru");
const pieces = [
  "pawn",
  "knight",
  "bishop",
  "queen",
  "black-bishop",
  "king",
  "rook",
  "black-knight",
];
const tints = ["blue", "green", "violet", "coral", "gold", "teal"];

// Keep the decorative cover stable through renames, filtering and reordering.
function cover(id: string) {
  let value = 0;
  for (const char of id) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  const piece = pieces[value % pieces.length];
  const tint = tints[Math.floor(value / pieces.length) % tints.length];
  return `${piece} ${tint}`;
}

export function Heading({
  item,
  count,
  open,
}: {
  item: Entry;
  count: number;
  open?: () => void;
}) {
  const form = plural.select(count);
  return (
    <div className="book-heading">
      <span className={`cover ${cover(item.id)}`} aria-hidden="true" />
      <div className="grow">
        {open ? (
          <h2>
            <button className="open-book" onClick={open} title={item.title}>
              <span className="truncate">{item.title}</span>
            </button>
          </h2>
        ) : (
          <h1>{item.title}</h1>
        )}
        <div className="book-meta">
          {item.metadata.type}
          {count > 0 &&
            ` · ${count} ${form === "one" ? "глава" : form === "few" ? "главы" : "глав"}`}
        </div>
      </div>
    </div>
  );
}

function Card({
  item,
  open,
  onTag,
}: {
  item: LibraryEntry;
  open: OpenNote;
  onTag: (name: string) => void;
}) {
  const { metadata, preview_chapters: chapters, chapter_count: count } = item;
  return (
    <article className="book" aria-label={item.title} data-book={item.id}>
      <Heading item={item} count={count} open={() => open(item)} />
      {chapters.length ? (
        <div className="chapter-preview">
          {chapters.map((ch) => (
            <button
              key={ch.id}
              title={ch.title}
              onClick={() => open(item, ch.id)}
            >
              <span className="truncate">{ch.title}</span>
            </button>
          ))}
          {count > chapters.length && (
            <button onClick={() => open(item)}>
              Ещё {count - chapters.length}
            </button>
          )}
        </div>
      ) : (
        item.excerpt && <p className="excerpt">{item.excerpt}</p>
      )}
      {!!metadata.tags.length && (
        <div className="book-tags">
          {metadata.tags.map((t) => (
            <Tag key={t} name={t} onClick={() => onTag(t)} />
          ))}
        </div>
      )}
    </article>
  );
}

export function Library({
  notes,
  filters,
  apply,
  open,
  create,
  restore,
  importFiles,
  busy,
  active,
}: {
  notes: LibraryEntry[];
  filters: Filters;
  apply: (next: Filters) => void;
  open: OpenNote;
  create: () => void;
  restore: LibraryPlace;
  importFiles: () => void;
  busy: boolean;
  active: boolean;
}) {
  const { query, kind, tags, sort } = filters;
  const [picker, show] = useState(false);
  const pane = useRef<HTMLDivElement>(null);
  const pendingEnter = useRef(false);
  const [shown, extend] = useState(restore.shown ?? batch);
  const [found, matches] = useState<{
    term: string;
    notes: LibraryEntry[];
    ids: Set<string>;
    error?: string;
  }>();
  const term = query.trim();
  useEffect(() => {
    if (!active || !term) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const ids = await searchStudies(term);
        if (!stale) matches({ term, notes, ids: new Set(ids) });
      } catch (e) {
        if (!stale)
          matches({ term, notes, ids: new Set(), error: errorMessage(e) });
      }
    }, 100);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term, notes, active]);
  const match =
    term && found?.term === term && found.notes === notes ? found : undefined;
  const searching = !!term && !match;
  const results = useMemo(() => {
    if (searching) return [];
    const rows = selectedNotes(notes, tags, match?.ids, kind);
    if (sort === "title")
      rows.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    if (sort === "chapters")
      rows.sort((a, b) => b.chapter_count - a.chapter_count);
    return rows;
  }, [notes, tags, match, kind, sort, searching]);
  const hasTags = !!tags.tags.length || tags.noTags;
  const filtered = !!(hasTags || kind || query);
  const reset = () => apply({ ...initialFilters, sort });
  const toggle = (name: string) => {
    const selected = (t: string) => norm(t) === norm(name);
    const next = tags.tags.some(selected)
      ? tags.tags.filter((t) => !selected(t))
      : [...tags.tags, name];
    apply({ ...filters, tags: { ...tags, tags: next, noTags: false } });
  };
  useLayoutEffect(() => {
    if (!active || busy || searching) return;
    const grid = pane.current!;
    extend(restore.shown ?? batch);
    grid.scrollTop = restore.top;
    if (restore.id && !document.activeElement?.matches(".book-filters input"))
      grid
        .querySelector<HTMLButtonElement>(
          `[data-book="${CSS.escape(restore.id)}"] .open-book`,
        )
        ?.focus({ preventScroll: true });
  }, [active, busy, searching, restore]);
  function choose(n: LibraryEntry, chapterId?: string) {
    restore.top = pane.current!.scrollTop;
    restore.id = n.id;
    open(n, chapterId);
  }
  function first() {
    pane.current?.querySelector<HTMLButtonElement>(".open-book")?.focus();
  }
  useEffect(() => {
    if (!pendingEnter.current || searching) return;
    pendingEnter.current = false;
    if (active && !busy && results.length) choose(results[0]);
  }, [searching, results, busy, active]);
  return (
    <main
      className="bookcase column"
      aria-label="Библиотека знаний"
      aria-busy={busy || searching}
      inert={busy}
    >
      <div className="book-filters">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            first();
          }}
        >
          <input
            type="search"
            aria-label="Поиск по знаниям"
            placeholder="Поиск по знаниям"
            value={query}
            onChange={(e) => {
              pendingEnter.current = false;
              apply({ ...filters, query: e.target.value });
            }}
            onBlur={() => {
              pendingEnter.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                first();
              }
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (searching) pendingEnter.current = true;
                else if (results.length) choose(results[0]);
              }
            }}
          />
          <button
            type="submit"
            className="primary"
            aria-label="Найти"
            title="Найти"
          >
            <Glyph name="Search" />
          </button>
        </form>
        <label className="book-select">
          <select
            aria-label="Тип знания"
            value={kind}
            onChange={(e) => apply({ ...filters, kind: e.target.value })}
          >
            <option value="">Все типы</option>
            {kinds.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <Glyph name="DownTriangle" />
        </label>
        <button
          className="select-tags"
          title={tagName(tags)}
          aria-pressed={hasTags}
          onClick={() => show(true)}
        >
          <Icon name="tag" />
          Теги
        </button>
        <label className="book-select order">
          <select
            aria-label="Сортировка"
            value={sort}
            onChange={(e) => apply({ ...filters, sort: e.target.value })}
          >
            <option value="recent">Сначала новые</option>
            <option value="title">По названию</option>
            <option value="chapters">Больше глав</option>
          </select>
          <Glyph name="DownTriangle" />
        </label>
        <button
          className="import-books"
          aria-label="Добавить PGN"
          title="Добавить PGN"
          onClick={importFiles}
        >
          <Icon name="folder" size={22} />
        </button>
        <Action
          className="create-book"
          name="PlusButton"
          label="Создать знание"
          onClick={create}
        />
      </div>
      {filtered && (
        <div className="chosen-filters line wrap">
          {!searching && (
            <output>
              {results.length} из {notes.length}
            </output>
          )}
          {tags.noTags && (
            <button onClick={() => apply({ ...filters, tags: anyTags })}>
              Без тегов <Icon name="close" size={14} />
            </button>
          )}
          {tags.tags.map((t) => (
            <button
              key={t}
              aria-label={`Снять фильтр: ${t}`}
              onClick={() => toggle(t)}
            >
              <Tag name={t} />
              <Icon name="close" size={14} />
            </button>
          ))}
          <button onClick={reset}>Сбросить фильтры</button>
        </div>
      )}
      <div
        className="shelf scroll"
        ref={pane}
        onScroll={(e) => {
          if (!active || searching) return;
          const el = e.currentTarget;
          restore.top = el.scrollTop;
          if (
            shown < results.length &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 250
          ) {
            restore.shown = shown + batch;
            extend(restore.shown);
          }
        }}
        onKeyDown={(e) => {
          if (!(e.target as HTMLElement).closest(".open-book")) return;
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>(".open-book"),
          );
          const index = buttons.indexOf(e.target as HTMLButtonElement);
          const columns =
            buttons[1] &&
            buttons[1].closest("article")!.offsetTop ===
              buttons[0].closest("article")!.offsetTop
              ? 2
              : 1;
          const step = {
            ArrowDown: columns,
            ArrowUp: -columns,
            ArrowLeft: -1,
            ArrowRight: 1,
          }[e.key];
          if (!step) return;
          e.preventDefault();
          if (index + step < 0)
            document
              .querySelector<HTMLInputElement>(".book-filters input")
              ?.focus();
          else buttons[index + step]?.focus();
        }}
      >
        {searching ? (
          <div className="empty" role="status">
            Поиск…
          </div>
        ) : match?.error ? (
          <div className="empty" role="alert">
            {match.error}
          </div>
        ) : results.length ? (
          <div className="book-grid">
            {results.slice(0, shown).map((item) => (
              <Card key={item.id} item={item} open={choose} onTag={toggle} />
            ))}
          </div>
        ) : (
          <div className="empty" role="status">
            {notes.length ? "Ничего не найдено" : "Знаний нет"}
          </div>
        )}
      </div>
      {picker && (
        <Modal title="Теги" close={() => show(false)}>
          <TagPicker
            initial={tags}
            notes={notes}
            count={(s) => selectedNotes(notes, s, match?.ids, kind).length}
            apply={(s) => {
              apply({ ...filters, tags: s });
              show(false);
            }}
          />
        </Modal>
      )}
    </main>
  );
}
