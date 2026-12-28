import { useMemo, useRef, useState } from "react";
import { BoardSession } from "./BoardSession";
import { ChessBoard } from "./ChessBoard";
import {
  applyAppearance,
  boardImage,
  boards,
  importImages,
  loadAppearance,
  pieceImage,
  pieceSets,
  roles,
  saveAppearance,
  standard,
  type Appearance,
} from "./appearance";
import "./appearance.css";

export function AppearanceSettings({
  theme,
  onTheme,
}: {
  theme: string;
  onTheme: (theme: string) => void;
}) {
  const [value, set] = useState(loadAppearance);
  const [pieces, mode] = useState(true),
    [black, flip] = useState(false),
    [search, find] = useState("");
  const [error, fail] = useState(""),
    [busy, lock] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const session = useMemo(() => new BoardSession(), []);
  const current = pieces ? value.pieces : value.board;
  const available = pieces ? pieceSets : boards;
  const options = (pieces ? value.ownPieces : value.ownBoard)
    ? [["custom", pieces ? "Мои фигуры" : "Моя доска"], ...available]
    : available;
  const matches = options.filter(([id, label]) =>
    `${label} ${id}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  function change(update: Partial<Appearance>) {
    const next = { ...value, ...update };
    try {
      saveAppearance(next);
      set(next);
      fail("");
    } catch {
      applyAppearance(value);
      fail(
        "Не удалось сохранить оформление. Попробуй изображения меньшего размера.",
      );
    }
  }
  const resetSearch = () => {
    find("");
    list.current?.scrollTo(0, 0);
  };
  async function upload(files: File[]) {
    if (!files.length) return;
    lock(true);
    try {
      change(await importImages(files, pieces));
      resetSearch();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Не удалось открыть изображения");
    } finally {
      lock(false);
    }
  }
  return (
    <div className="appearance">
      <div className="appearance-preview">
        <label>
          Тема
          <select
            aria-label="Тема"
            value={theme}
            onChange={(e) => onTheme(e.target.value)}
          >
            <option value="light">Светлая</option>
            <option value="dark">Тёмная</option>
          </select>
        </label>
        <ChessBoard
          session={session}
          revision={0}
          readOnly
          onChange={() => {}}
        />
        <div className="appearance-current">
          <span>
            {pieceSets.find(([id]) => id === value.pieces)?.[1] ?? "Мои фигуры"}{" "}
            · {boards.find(([id]) => id === value.board)?.[1] ?? "Моя доска"}
          </span>
          <button
            disabled={busy}
            onClick={() => {
              change(standard);
              resetSearch();
            }}
          >
            Сбросить
          </button>
        </div>
      </div>
      <div className="appearance-picker">
        <div className="appearance-tabs">
          {["Фигуры", "Доска"].map((label, i) => (
            <button
              key={label}
              aria-pressed={pieces === (i === 0)}
              disabled={busy}
              onClick={() => {
                mode(!i);
                resetSearch();
                fail("");
              }}
            >
              {label}
            </button>
          ))}
          {pieces && (
            <button
              className="appearance-color"
              title="Цвет образцов"
              aria-label="Показать чёрные фигуры"
              aria-pressed={black}
              onClick={() => flip(!black)}
            >
              <span />
            </button>
          )}
        </div>
        <input
          type="search"
          aria-label="Фильтр оформления"
          placeholder="Фильтр"
          value={search}
          onChange={(e) => {
            find(e.target.value);
            list.current?.scrollTo(0, 0);
          }}
        />
        <div
          className={"appearance-list" + (pieces ? "" : " swatches")}
          ref={list}
        >
          {matches.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={current === id}
              disabled={busy}
              onClick={() => change(pieces ? { pieces: id } : { board: id })}
            >
              {pieces ? (
                <>
                  {roles.map((role) => (
                    <img
                      key={role}
                      src={pieceImage(value, id, (black ? "b" : "w") + role)}
                      alt=""
                      draggable={false}
                    />
                  ))}
                  <span>{label}</span>
                </>
              ) : (
                <span style={{ background: boardImage(value, id) }} />
              )}
            </button>
          ))}
          {!matches.length && <span>Ничего не найдено</span>}
        </div>
        <input
          key={String(pieces)}
          hidden
          ref={input}
          type="file"
          accept=".png,.webp,.jpg,.jpeg,.svg"
          multiple={pieces}
          onChange={(e) => {
            void upload(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <div className="appearance-import">
          <button
            disabled={busy}
            title={
              pieces
                ? "12 файлов wK, wQ, wR, wB, wN, wP, bK, bQ, bR, bB, bN, bP"
                : "Квадратное изображение доски 8×8"
            }
            onClick={() => input.current?.click()}
          >
            {pieces ? "Загрузить 12 фигур" : "Загрузить доску"}
          </button>
          {(pieces ? value.ownPieces : value.ownBoard) && (
            <button
              disabled={busy}
              onClick={() =>
                change(
                  pieces
                    ? {
                        ownPieces: undefined,
                        pieces:
                          current === "custom" ? standard.pieces : current,
                      }
                    : {
                        ownBoard: undefined,
                        board: current === "custom" ? standard.board : current,
                      },
                )
              }
            >
              Удалить свои
            </button>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
    </div>
  );
}
