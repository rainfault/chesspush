import { createContext, useContext, useState, type ReactNode } from "react";
import { norm } from "./material";

export type Colors = ReadonlyMap<string, string>;
export const TagColors = createContext<Colors>(new Map());

const palette = [
  "#f6cfca",
  "#f7ddbe",
  "#f6e9a7",
  "#d9eac9",
  "#c5e8e2",
  "#cfe4f8",
  "#e4d9f5",
  "#cc3333",
  "#b55414",
  "#d59120",
  "#517e20",
  "#16796e",
  "#176fc1",
  "#7751a6",
];

// Keep the exact background selected by the user in both themes. Choose a
// foreground with a contrast ratio of at least 4.5:1 against that background.
function tagStyle(color?: string) {
  if (!color) return;
  const [r, g, b] = [1, 3, 5].map((i) => {
    const channel = parseInt(color.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    backgroundColor: color,
    color: light >= 0.51 ? "#393939" : light >= 0.18 ? "#000" : "#fff",
  };
}

export function Tag({
  name,
  onClick,
  remove,
}: {
  name: string;
  onClick?: () => void;
  remove?: ReactNode;
}) {
  const style = tagStyle(useContext(TagColors).get(norm(name)));
  if (remove)
    return (
      <span className="editable-tag" style={style}>
        <button
          className="chip"
          type="button"
          aria-label={`Цвет тега ${name}`}
          title="Цвет тега"
          aria-haspopup="dialog"
          onClick={onClick}
        >
          {name}
        </button>
        {remove}
      </span>
    );
  if (onClick)
    return (
      <button type="button" className="chip" style={style} onClick={onClick}>
        {name}
      </button>
    );
  return (
    <span className="chip" style={style}>
      {name}
    </span>
  );
}

export function TagStrip({ tags }: { tags: string[] }) {
  return (
    <span className="tag-strip" title={tags.join(", ")}>
      {tags.slice(0, 3).map((name) => (
        <Tag key={name} name={name} />
      ))}
      {tags.length > 3 && <span className="muted">+{tags.length - 3}</span>}
    </span>
  );
}

function parseHex(input: string) {
  const hex = input.trim().replace(/^#/, "").toLowerCase();
  if (/^[a-f\d]{6}$/.test(hex)) return `#${hex}`;
  if (/^[a-f\d]{3}$/.test(hex)) return `#${hex.replace(/./g, "$&$&")}`;
}

export function TagColorPicker({
  name,
  apply,
}: {
  name: string;
  apply: (colors: Colors) => void;
}) {
  const colors = useContext(TagColors);
  const key = norm(name);
  const [input, edit] = useState(colors.get(key) ?? "");
  const color = parseHex(input);
  const invalid = !!input.trim() && !color;
  return (
    <form
      className="tag-color stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (invalid) return;
        const next = new Map(colors);
        if (color) next.set(key, color);
        else next.delete(key);
        apply(next);
      }}
    >
      <div className="swatches">
        {palette.map((value) => (
          <button
            type="button"
            key={value}
            aria-label={value}
            title={value}
            style={tagStyle(value)}
            aria-pressed={value === color}
            onClick={() => edit(value)}
          >
            {value === color && (
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path
                  d="M3 8l3 3 7-7"
                  stroke="currentColor"
                  strokeWidth="2"
                  fill="none"
                />
              </svg>
            )}
          </button>
        ))}
      </div>
      <div className="line">
        <input
          type="color"
          aria-label="Произвольный цвет"
          title="Произвольный цвет"
          value={color ?? "#176fc1"}
          onChange={(e) => edit(e.target.value)}
        />
        <input
          className="grow mono"
          aria-label="HEX"
          placeholder="#RRGGBB"
          spellCheck={false}
          aria-invalid={invalid}
          value={input}
          onChange={(e) => edit(e.target.value)}
        />
        <button
          type="button"
          className="soft"
          aria-pressed={!input}
          onClick={() => edit("")}
        >
          Без цвета
        </button>
      </div>
      {invalid && <div role="alert">Введите цвет в формате #RRGGBB.</div>}
      <div className="line divided">
        <span className="chip" style={tagStyle(color)}>
          {name}
        </span>
        <button className="primary" type="submit" disabled={invalid}>
          Готово
        </button>
      </div>
    </form>
  );
}
