import { useContext, useEffect, useRef, useState } from "react";
import { tagSuggestions } from "../api";
import { errorMessage } from "../../api";
import { prepareChapters } from "./api";
import {
  readRecovery,
  writeRecovery,
  clearRecovery,
  colorChanges,
  detachedText,
} from "./recovery";
import { position, to, type Cursor } from "./Board";
import {
  addTags,
  appendChapters,
  type Entry,
  kinds,
  links,
  norm,
  type Example,
  type Note,
} from "./material";
import { Icon, kindIcon, Modal, Tool } from "./ui";
import { Tag, TagColorPicker, TagColors, type Colors } from "./Tags";
export function Relations({
  notes,
  selected,
  change,
  follow,
  disabled,
}: {
  notes: Entry[];
  selected: string[];
  change: (ids: string[]) => void;
  follow?: (note: Entry) => void;
  disabled?: boolean;
}) {
  const [query, search] = useState("");
  const [cursor, focus] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  const rows = notes.filter((n) =>
    norm([n.title, ...n.metadata.tags].join(" ")).includes(norm(query)),
  );
  const linked = notes.filter((n) => selected.includes(n.id));
  const menuId = follow ? "study-links" : "link-menu";
  function toggle(id: string) {
    if (disabled) return;
    change(
      selected.includes(id)
        ? selected.filter((x) => x !== id)
        : [...selected, id],
    );
  }
  useEffect(() => {
    menu.current
      ?.querySelector(".focused")
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor, query]);
  return (
    <div className="relations">
      <div className="link-anchor">
        <button
          className="soft link-toggle"
          popoverTarget={menuId}
          aria-label="Добавить связь"
          title="Добавить связь"
          onClick={() => {
            search("");
            focus(0);
          }}
        >
          <Icon name="link" />
          {follow ? "Связи" : "Добавить связь"}
          <Icon name={follow ? "plus" : "down"} size={14} />
        </button>
      </div>
      <div
        className="link-menu"
        ref={menu}
        id={menuId}
        popover="auto"
        onToggle={(e) => {
          if (e.newState === "open") {
            e.currentTarget
              .querySelector("input")
              ?.focus({ preventScroll: true });
            e.currentTarget.querySelector(".scroll")!.scrollTop = 0;
          }
        }}
      >
        <input
          type="search"
          aria-label="Поиск связей"
          placeholder="Название или тег"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            focus(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              menu.current?.hidePopover();
              return;
            }
            if (!rows.length) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              focus(
                (cursor + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                  rows.length,
              );
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (rows[cursor]) toggle(rows[cursor].id);
            }
          }}
        />
        <div className="scroll">
          {!rows.length && (
            <div className="muted padded">Ничего не найдено</div>
          )}
          {rows.map((n, i) => (
            <button
              key={n.id}
              disabled={disabled}
              aria-pressed={selected.includes(n.id)}
              className={"line" + (i === cursor ? " focused" : "")}
              onClick={() => {
                toggle(n.id);
                focus(i);
              }}
            >
              <Icon name={kindIcon[n.metadata.type]} size={16} />
              <span className="grow">{n.title}</span>
              {selected.includes(n.id) && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      </div>
      {linked.map((n) => (
        <div className="line relation" key={n.id}>
          {follow ? (
            <button className="jump grow" onClick={() => follow(n)}>
              {n.title}
            </button>
          ) : (
            <span className="grow">{n.title}</span>
          )}
          <Tool
            icon="close"
            label={`Удалить связь: ${n.title}`}
            disabled={disabled}
            onClick={() => toggle(n.id)}
          />
        </div>
      ))}
    </div>
  );
}

export function Import({
  close,
  add,
  mode,
}: {
  close: () => void;
  add: (examples: Example[]) => void;
  mode: string;
}) {
  const [tab, select] = useState(mode);
  const [fen, setFen] = useState("");
  const [pgn, setPgn] = useState("");
  const [title, name] = useState("");
  const [error, warn] = useState("");
  const [busy, wait] = useState(false);
  async function submit() {
    if (busy) return;
    wait(true);
    try {
      const chapters = await prepareChapters(
        tab === "PGN" ? pgn : undefined,
        tab === "FEN" ? fen : undefined,
      );
      if (title.trim()) chapters[0].title = title.trim();
      add(chapters);
    } catch (e) {
      warn(
        tab === "PGN"
          ? `Проверьте PGN. ${errorMessage(e)}`
          : "Проверьте FEN и расстановку фигур.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title="Добавить главу"
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="switch">
        {["FEN", "PGN"].map((x) => (
          <button
            key={x}
            aria-pressed={tab === x}
            onClick={() => {
              select(x);
              warn("");
            }}
          >
            {x}
          </button>
        ))}
      </div>
      <label>
        Название главы
        <input value={title} onChange={(e) => name(e.target.value)} />
      </label>
      {tab === "FEN" ? (
        <label>
          Начальная FEN
          <textarea
            className="mono"
            rows={3}
            placeholder="Стандартная позиция"
            value={fen}
            onChange={(e) => setFen(e.target.value)}
          />
        </label>
      ) : (
        <>
          <label>
            Файл PGN
            <input
              type="file"
              accept=".pgn,.txt"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  setPgn(await file.text());
                } catch {
                  warn("Не удалось открыть файл");
                }
              }}
            />
          </label>
          <label>
            PGN
            <textarea
              className="mono"
              rows={9}
              value={pgn}
              onChange={(e) => setPgn(e.target.value)}
              placeholder="1. e4 e5 (1... c5) 2. Nf3 *"
            />
          </label>
        </>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="line end">
        <button disabled={busy} onClick={close}>
          Отмена
        </button>
        <button
          className="primary"
          disabled={busy || (tab === "PGN" && !pgn.trim())}
          onClick={submit}
        >
          Добавить
        </button>
      </div>
    </Modal>
  );
}

export function Editor({
  initial,
  notes,
  known,
  cursor,
  importMode,
  busy,
  error,
  save,
  cancel,
}: {
  initial: Note;
  notes: Entry[];
  importMode?: boolean;
  busy: boolean;
  error: string;
  known: string[];
  cursor: Cursor;
  save: (
    note: Note,
    cursor: Cursor,
    related: string[],
    colors: Colors,
    original: Colors,
  ) => void;
  cancel: () => void;
}) {
  const [recovery] = useState(() => readRecovery(initial));
  const [detached] = useState(() => detachedText(initial, !!recovery));
  const [draft, setDraft] = useState(() => structuredClone(initial));
  const [at, set] = useState(cursor);
  const [dialog, open] = useState("");
  useEffect(() => {
    if (recovery) open("recover");
    else if (importMode) open("PGN");
  }, [recovery, importMode]);
  const [tag, type] = useState("");
  const [original] = useState(useContext(TagColors));
  const [colors, setColors] = useState(original);
  const [unprotected, warning] = useState(false);
  useEffect(() => {
    if (!detached) return;
    try {
      localStorage.setItem(
        `chesspush.knowledge.orphan.${initial.id}`,
        detached,
      );
    } catch {
      warning(true);
    }
  }, [detached, initial.id]);
  const [colorTag, chooseColor] = useState("");
  const [related, connect] = useState(() =>
    links(initial, notes).map((n) => n.id),
  );
  const m = draft.metadata;
  const pos = position(draft, at);
  const isNew = !draft.revision;
  const update = () => setDraft({ ...draft });
  const first = useRef(draft);
  const firstLinks = useRef(related);
  useEffect(() => {
    if (
      dialog === "recover" ||
      (first.current === draft &&
        firstLinks.current === related &&
        colors === original)
    )
      return;
    const ok = writeRecovery({
      draft,
      cursor: at,
      related,
      colors: [...colorChanges(original, colors)],
    });
    warning(!ok);
  }, [draft, related, colors, at, dialog, original]);
  const add = (value: string) => {
    m.tags = addTags(m.tags, value, known);
    type("");
    update();
  };
  const [recent, recentTags] = useState<string[]>([]);
  useEffect(() => {
    if (!tag.trim()) return;
    let stale = false;
    void tagSuggestions(tag)
      .then((t) => {
        if (!stale) recentTags(t);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [tag]);
  const suggestions = [...new Set([...recent, ...known])]
    .filter(
      (t) =>
        norm(t).includes(norm(tag)) && !m.tags.some((v) => norm(v) === norm(t)),
    )
    .slice(0, 20);
  function discard() {
    if (busy) return;
    clearRecovery(initial);
    cancel();
  }
  return (
    <Modal title={isNew ? "Создать знание" : "Изменить знание"} close={discard}>
      {unprotected && (
        <span role="alert">Черновик доступен только до закрытия окна</span>
      )}
      {detached && (
        <details>
          <summary>Черновик другой версии</summary>
          <textarea
            rows={5}
            aria-label="Сохранённый черновик"
            readOnly
            value={detached}
            onFocus={(e) => e.target.select()}
          />
        </details>
      )}
      <div className="line wrap">
        <label className="grow">
          Название
          <input
            autoFocus={isNew}
            value={draft.title}
            onChange={(e) => {
              draft.title = e.target.value;
              update();
            }}
          />
        </label>
        <label>
          Тип
          <select
            value={m.type}
            onChange={(e) => {
              m.type = e.target.value;
              update();
            }}
          >
            {kinds.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Содержание
        <textarea
          className="note-text"
          rows={pos ? 5 : 7}
          value={m.text}
          onChange={(e) => {
            m.text = e.target.value;
            update();
          }}
        />
      </label>
      <TagColors.Provider value={colors}>
        <div className="field">
          Теги
          <div className="tagbox">
            {m.tags.map((t) => (
              <Tag
                key={t}
                name={t}
                onClick={() => chooseColor(t)}
                remove={
                  <Tool
                    icon="close"
                    label={`Удалить тег ${t}`}
                    onClick={() => {
                      m.tags = m.tags.filter((x) => x !== t);
                      update();
                    }}
                  />
                }
              />
            ))}
            <div className="tag-entry line">
              <input
                aria-label="Новый тег"
                value={tag}
                placeholder="Добавить тег"
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    add(tag);
                  }
                  if (e.key === "Backspace" && !tag) {
                    m.tags.pop();
                    update();
                  }
                }}
                onPaste={(e) => {
                  const s = e.clipboardData.getData("text");
                  if (/[,;\n]/.test(s)) {
                    e.preventDefault();
                    add(s);
                  }
                }}
              />
              <Tool
                icon="plus"
                label="Добавить тег"
                disabled={!tag.trim()}
                onClick={() => add(tag)}
              />
            </div>
          </div>
          {tag && suggestions.length > 0 && (
            <div className="line wrap">
              {suggestions.map((t) => (
                <Tag key={t} name={t} onClick={() => add(t)} />
              ))}
            </div>
          )}
        </div>
        {colorTag && (
          <Modal title="Цвет тега" close={() => chooseColor("")}>
            <TagColorPicker
              name={colorTag}
              apply={(next) => {
                setColors(next);
                chooseColor("");
              }}
            />
          </Modal>
        )}
      </TagColors.Provider>
      <Relations
        notes={notes.filter((n) => n.id !== draft.id)}
        selected={related}
        change={connect}
      />
      {pos && (
        <label>
          Сторона
          <select
            aria-label="Сторона знания"
            disabled={
              !!(
                draft.metadata.repertoire_attachment as {
                  active?: boolean;
                }
              )?.active
            }
            value={draft.side}
            onChange={(e) => {
              draft.side = e.target.value as Note["side"];
              update();
            }}
          >
            <option value="both">Обе стороны</option>
            <option value="white">За белых</option>
            <option value="black">За чёрных</option>
          </select>
        </label>
      )}
      {isNew && (
        <div className="line wrap">
          {pos && (
            <input
              readOnly
              aria-label="FEN главы"
              value={pos.c.initial_fen}
              onFocus={(e) => e.target.select()}
            />
          )}
          <button className="soft" onClick={() => open("FEN")}>
            <Icon name="plus" />
            Добавить новую главу
          </button>
          <button className="soft" onClick={() => open("PGN")}>
            Импорт PGN
          </button>
        </div>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="line end">
        <button onClick={discard} disabled={busy}>
          Отмена
        </button>
        <button
          className="primary"
          disabled={
            busy ||
            !draft.title.trim() ||
            (!draft.chapters.length && !m.text.trim())
          }
          onClick={() => {
            draft.title = draft.title.trim();
            m.tags = addTags(m.tags, tag, known);
            save(draft, at, related, colors, original);
          }}
        >
          {isNew ? "Создать" : "Сохранить"}
        </button>
      </div>
      {dialog === "recover" && recovery && (
        <Modal title="Восстановить черновик?" close={cancel}>
          <p>{recovery.draft.title}</p>
          <div className="line end">
            <button
              onClick={() => {
                clearRecovery(initial);
                open(importMode ? "PGN" : "");
              }}
            >
              Отбросить
            </button>
            <button
              className="primary"
              onClick={() => {
                const next = new Map(original);
                for (const [k, v] of recovery.colors)
                  if (v) next.set(k, v);
                  else next.delete(k);
                setColors(next);
                connect(recovery.related);
                setDraft(recovery.draft);
                set(recovery.cursor);
                open("");
              }}
            >
              Восстановить
            </button>
          </div>
        </Modal>
      )}
      {(dialog === "FEN" || dialog === "PGN") && (
        <Import
          mode={dialog}
          close={() => open("")}
          add={(chapters) => {
            appendChapters(draft, chapters);
            set(to(chapters[0]));
            update();
            open("");
          }}
        />
      )}
    </Modal>
  );
}
