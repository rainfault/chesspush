import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { licon, type LiconKey } from "../../../public/lichess/licon";
import { anyTags, norm, type Entry, type Tags } from "./material";
import { Tag } from "./Tags";

const glyphs = {
  first: "JumpFirst",
  last: "JumpLast",
  left: "JumpPrev",
  right: "JumpNext",
  flip: "ChasingArrows",
  target: "Bullseye",
  menu: "Hamburger",
  comment: "BubbleSpeech",
  book: "StudyBoard",
  cogs: "Cogs",
  expand: "Expand",
} as const satisfies Record<string, LiconKey>;

const paths = {
  settings:
    "M10 3h4l.6 2.4 2 .9 2.2-1.1 2 3.5-1.9 1.7v3.2l1.9 1.7-2 3.5-2.2-1.1-2 .9L14 21h-4l-.6-2.4-2-.9-2.2 1.1-2-3.5 1.9-1.7v-3.2L3.2 8.7l2-3.5 2.2 1.1 2-.9zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  shapes: "M10 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM9 13 20 2M12 2h8v8",
  circle: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0",
  diagonal: "M4 20 20 4M9 4h11v11",
  tree: "M5 3v14m0-4c0-6 13-1 13-6M5 17a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5ZM18 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5Z",
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2.4 5.6L22 22",
  close: "m6 6 12 12M6 18 18 6",
  plus: "M12 4v16M4 12h16",
  tag: "M3 4v7l10 10 8-8L11 3H4Zm5 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z",
  edit: "m4 15 12-12 5 5L9 20l-6 1Zm10-10 5 5",
  library: "M3 3h4v18H3zM10 3h3v18h-3zM15 5l3-1 4 16-3 1z",
  link: "M10 14 14 10m-5-1 4-4a4.25 4.25 0 0 1 6 6l-3 3m-1 1-4 4a4.25 4.25 0 0 1-6-6l3-3",
  pin: "M10 4h4l4 4v4l2 2H4l2-2V8zM12 14v7",
  back: "M21 12H3m8-8-8 8 8 8",
  arrow: "M3 12h18m-7-7 7 7-7 7",
  down: "m6 9 6 6 6-6",
  up: "m6 15 6-6 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  moon: "M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z",
  check: "m4 12 5 5L20 6",
  bin: "M3 6h18M9 6V3h6v3m-9 0 1 15h10l1-15m-8 5v6m4-6v6",
  reset: "M4 9a9 9 0 1 1 1 9M4 3v6h6",
  folder: "M3 5h6l2 2h10v13H3z",
  board: "M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18",
  pattern:
    "M3 7l4-4 4 4-4 4zm10 0 4-4 4 4-4 4zM3 17l4-4 4 4-4 4zm10 0 4-4 4 4-4 4z",
  steps: "M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11",
  idea: "M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4",
  note: "M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3",
  filter: "M3 6h6m4 0h8M3 18h10m4 0h4M9 4h4v4H9zm4 12h4v4h-4z",
};
export type SymbolName = keyof typeof paths | keyof typeof glyphs;
export const kindIcon: Record<string, SymbolName> = {
  Заметка: "note",
  Паттерн: "pattern",
  Позиция: "board",
  Теория: "book",
  Принцип: "idea",
  Алгоритм: "steps",
  Рекомендация: "check",
};
export function Icon({ name, size = 18 }: { name: SymbolName; size?: number }) {
  if (name in glyphs)
    return (
      <i className="licon" aria-hidden="true" style={{ fontSize: size }}>
        {licon[glyphs[name as keyof typeof glyphs]]}
      </i>
    );
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name as keyof typeof paths]} />
    </svg>
  );
}
export function Tool({
  icon,
  label,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: SymbolName;
  label: string;
}) {
  return (
    <button
      type="button"
      className="tool"
      aria-label={label}
      title={label}
      {...props}
    >
      <Icon name={icon} />
    </button>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modal-body">
        <div className="line">
          <h2 className="grow">{title}</h2>
          <Tool icon="close" label="Закрыть" onClick={close} />
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function tagName({ tags, noTags }: Tags) {
  return noTags
    ? "Без тегов"
    : tags.length === 0
      ? "Все теги"
      : tags.join(", ");
}

export function TagPicker({
  notes,
  initial,
  apply,
  count,
}: {
  notes: Entry[];
  initial: Tags;
  apply: (selection: Tags) => void;
  count: (selection: Tags) => number;
}) {
  const [selection, set] = useState(initial);
  const [query, search] = useState("");
  const { tags, all, noTags } = selection;
  const counts = new Map<string, number>();
  const names = new Map(tags.map((t) => [norm(t), t]));
  for (const n of notes) {
    const seen = new Set<string>();
    for (const tag of n.metadata.tags) {
      const key = norm(tag);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!names.has(key)) names.set(key, tag);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const known = [...names.values()]
    .filter((t) => norm(t).includes(norm(query)))
    .sort((a, b) => a.localeCompare(b, "ru"));
  return (
    <div className="tag-filter column">
      <input
        type="search"
        aria-label="Найти тег"
        placeholder="Найти тег"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="switch">
        <button
          aria-pressed={all}
          onClick={() => set({ ...selection, all: true })}
        >
          Все выбранные
        </button>
        <button
          aria-pressed={!all}
          onClick={() => set({ ...selection, all: false })}
        >
          Любой из них
        </button>
      </div>
      <div className="scroll">
        {!query && (
          <label>
            <input
              type="checkbox"
              checked={noTags}
              onChange={() => set({ ...selection, tags: [], noTags: !noTags })}
            />
            Без тегов
            <span>{notes.filter((n) => !n.metadata.tags.length).length}</span>
          </label>
        )}
        {known.map((t) => (
          <label key={t}>
            <input
              type="checkbox"
              checked={tags.includes(t)}
              onChange={() =>
                set({
                  ...selection,
                  noTags: false,
                  tags: tags.includes(t)
                    ? tags.filter((x) => x !== t)
                    : [...tags, t],
                })
              }
            />
            <Tag name={t} />
            <span>{counts.get(norm(t)) ?? 0}</span>
          </label>
        ))}
        {query && !known.length && <div className="empty">Тег не найден</div>}
      </div>
      <div className="line end">
        <button
          onClick={() => {
            set(anyTags);
            search("");
          }}
        >
          Сбросить
        </button>
        <button className="primary" onClick={() => apply(selection)}>
          Применить · {count(selection)}
        </button>
      </div>
    </div>
  );
}

export function Glyph({ name }: { name: LiconKey }) {
  return (
    <i className="licon" aria-hidden="true">
      {licon[name]}
    </i>
  );
}

export function Action({
  name,
  label,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  name?: LiconKey;
  label: string;
}) {
  return (
    <button type="button" aria-label={label} title={label} {...props}>
      {name && <Glyph name={name} />}
      {children}
    </button>
  );
}
