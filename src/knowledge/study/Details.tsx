import { useState } from "react";
import type { Note, Example } from "./material";
import { Modal, Action } from "./ui";
export function PgnHeaders({
  headers,
  change,
}: {
  headers: Example["headers"];
  change: (headers: Example["headers"]) => void;
}) {
  const keys = new Set([
    "White",
    "Black",
    "Event",
    "Result",
    ...Object.keys(headers),
  ]);
  keys.delete("FEN");
  keys.delete("SetUp");
  keys.delete("Variant");
  keys.delete("ChapterName");
  keys.delete("ChessPushTags");
  const [adding, add] = useState(false);
  return (
    <div className="headers">
      {[...keys].map((k) => (
        <label key={k}>
          {k}
          {k === "Result" ? (
            <select
              value={headers[k] || "*"}
              onChange={(e) => change({ ...headers, [k]: e.target.value })}
            >
              {["*", "1-0", "0-1", "1/2-1/2"].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          ) : (
            <input
              maxLength={4096}
              value={headers[k] ?? ""}
              onChange={(e) => change({ ...headers, [k]: e.target.value })}
            />
          )}
        </label>
      ))}
      <button disabled={keys.size >= 64} onClick={() => add(true)}>
        Добавить заголовок
      </button>
      {adding && (
        <Modal title="Добавить заголовок PGN" close={() => add(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              const field = e.currentTarget.elements.namedItem(
                "header",
              ) as HTMLInputElement;
              if (keys.has(field.value)) {
                field.setCustomValidity("Этот заголовок уже есть");
                field.reportValidity();
                return;
              }
              change({ ...headers, [field.value]: "" });
              add(false);
            }}
          >
            <label>
              Поле
              <input
                name="header"
                required
                maxLength={64}
                onInput={(e) => e.currentTarget.setCustomValidity("")}
                pattern="(?!FEN$|SetUp$|Variant$|ChapterName$|ChessPushTags$)[A-Za-z][A-Za-z0-9_]*"
              />
            </label>
            <button type="submit" className="primary">
              Добавить
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function ChapterSettings({
  item,
  chapter,
  close,
  update,
  remove,
}: {
  item: Note;
  chapter: Example;
  close: () => void;
  update: () => void;
  remove: () => void;
}) {
  const [title, name] = useState(chapter.title);
  const [headers, change] = useState(chapter.headers);
  const [order, move] = useState(item.chapters.indexOf(chapter));
  const [confirm, ask] = useState(false);
  const blocked =
    item.chapters.length > 1
      ? ""
      : (item.metadata.repertoire_attachment as { active?: boolean })?.active
        ? "Сначала отключите знание от репертуара."
        : !item.metadata.text.trim()
          ? "Для знания без глав нужен текст."
          : "";
  if (confirm)
    return (
      <Modal title="Удалить главу с вариантами?" close={() => ask(false)}>
        <p>{chapter.title}</p>
        {blocked && <div role="alert">{blocked}</div>}
        <div className="line end">
          <button onClick={() => ask(false)}>Отмена</button>
          <button className="red" disabled={!!blocked} onClick={remove}>
            Удалить
          </button>
        </div>
      </Modal>
    );
  return (
    <Modal title="Настройки главы" close={close}>
      <label>
        Название главы
        <input value={title} onChange={(e) => name(e.target.value)} />
      </label>
      <label>
        Номер главы
        <select value={order} onChange={(e) => move(Number(e.target.value))}>
          {item.chapters.map((ch, i) => (
            <option value={i} key={ch.id}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary>Заголовки PGN</summary>
        <PgnHeaders headers={headers} change={change} />
      </details>
      <div className="line">
        <Action
          className="red"
          name="Trash"
          label="Удалить главу"
          onClick={() => ask(true)}
        />
        <button className="spacer" onClick={close}>
          Отмена
        </button>
        <button
          className="primary"
          disabled={!title.trim()}
          onClick={() => {
            chapter.title = title.trim();
            chapter.headers = headers;
            item.chapters.splice(item.chapters.indexOf(chapter), 1);
            item.chapters.splice(order, 0, chapter);
            update();
            close();
          }}
        >
          Сохранить
        </button>
      </div>
    </Modal>
  );
}
