export const pieceSets = [
  ["cburnett", "Cburnett"],
  ["merida", "Merida"],
  ["chessnut", "Chessnut"],
  ["mpchess", "MPChess"],
  ["firi", "Firi"],
  ["pirouetti", "Pirouetti"],
  ["celtic", "Celtic"],
  ["fantasy", "Fantasy"],
  ["spatial", "Spatial"],
  ["papercut", "Papercut"],
  ["totoy", "Totoy"],
  ["pixel", "Pixel"],
  ["rhosgfx", "RhosGFX"],
  ["kiwen-suwi", "Kiwen Suwi"],
  ["shapes", "Shapes"],
  ["letter", "Letter"],
];

// Coordinate inks are independent from the image, including for textured boards.
export const boards = [
  ["brown.png", "Коричневая", "#f0d9b5", "#946f51"],
  ["blue.png", "Голубая", "#dee3e6", "#506777"],
  ["green.png", "Зелёная", "#ffffdd", "#507334"],
  ["classic", "Классическая зелёная", "#eeeed2", "#567337"],
  ["purple.png", "Фиолетовая", "#ede7fa", "#482958"],
  ["ic.png", "IC", "#fff", "#707043"],
  ["wood.jpg", "Дерево", "#ffe9bf", "#683414"],
  ["wood2.jpg", "Дерево 2", "#fbe9ca", "#422c12"],
  ["wood3.jpg", "Дерево 3", "#f3e6cd", "#543d21"],
  ["wood4.jpg", "Дерево 4", "#ffe9be", "#51331b"],
  ["maple.jpg", "Клён", "#ffe5bf", "#784327"],
  ["maple2.jpg", "Клён 2", "#ffe4c9", "#784729"],
  ["olive.jpg", "Олива", "#eee8da", "#4b4436"],
  ["blue2.jpg", "Синяя", "#e0f1ff", "#22394e"],
  ["blue3.jpg", "Синяя 2", "#ddecff", "#284d74"],
  ["blue-marble.jpg", "Голубой мрамор", "#fdfbf3", "#465970"],
  ["marble.jpg", "Мрамор", "#f4fff3", "#293929"],
  ["green-plastic.png", "Пластик", "#f1f6b2", "#32733d"],
  ["grey.jpg", "Серая", "#f5f5f5", "#393939"],
  ["metal.jpg", "Металл", "#fff", "#454545"],
  ["canvas2.jpg", "Холст", "#e8ebfa", "#475b70"],
  ["leather.jpg", "Кожа", "#fffcf1", "#725307"],
  ["purple-diag.png", "Диагонали", "#efe7f5", "#5c4473"],
  ["pink-pyramid.png", "Пирамиды", "#fffacf", "#ad3232"],
];
export const roles = ["R", "N", "B", "Q", "K", "P"];
const keys = ["w", "b"].flatMap((c) => roles.map((r) => c + r));
const storageKey = "chesspush.appearance.v1";
export interface Appearance {
  board: string;
  pieces: string;
  ownBoard?: string;
  ownPieces?: Record<string, string>;
}
export const standard: Appearance = {
  board: boards[0][0],
  pieces: pieceSets[0][0],
};
const validImage = (s: unknown) =>
  typeof s === "string" && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(s);
export function loadAppearance(): Appearance {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const ownBoard = validImage(value.ownBoard) ? value.ownBoard : undefined;
    const ownPieces = keys.every((k) => validImage(value.ownPieces?.[k]))
      ? value.ownPieces
      : undefined;
    return {
      board:
        boards.some(([id]) => id === value.board) ||
        (ownBoard && value.board === "custom")
          ? value.board
          : standard.board,
      pieces:
        pieceSets.some(([id]) => id === value.pieces) ||
        (ownPieces && value.pieces === "custom")
          ? value.pieces
          : standard.pieces,
      ownBoard,
      ownPieces,
    };
  } catch {
    return standard;
  }
}
export function pieceImage(value: Appearance, id: string, code: string) {
  return id === "custom"
    ? value.ownPieces![code]
    : `/lichess/piece/${id}/${code}.svg`;
}
export function boardImage(value: Appearance, id: string) {
  if (id === "classic")
    return "conic-gradient(#769656 25%,#eeeed2 0 50%,#769656 0 75%,#eeeed2 0) 0 0 / 25% 25%";
  return `url("${id === "custom" ? value.ownBoard : `/lichess/board/${id}`}") center / 100% 100%`;
}
export function applyAppearance(value: Appearance) {
  const root = document.documentElement;
  root.dataset.pieces = value.pieces;
  root.dataset.board = value.board;
  const ink = boards.find(([id]) => id === value.board);
  root.style.setProperty("--board-light", ink?.[2] ?? "#fff");
  root.style.setProperty("--coord-dark", ink?.[3] ?? "#252525");
  root.style.setProperty("--board-pattern", boardImage(value, value.board));
  for (const k of keys)
    root.style.setProperty(
      `--piece-${k}`,
      `url("${pieceImage(value, value.pieces, k)}")`,
    );
}
export function saveAppearance(value: Appearance) {
  localStorage.setItem(storageKey, JSON.stringify(value));
  applyAppearance(value);
}

// Store only decoded pixels. Original files and paths are not needed on restart.
async function raster(file: File, max: number) {
  if (
    !/^image\/(png|webp|jpeg|svg\+xml)$/.test(file.type) ||
    file.size > 8 * 1024 * 1024
  )
    throw Error(`Не удалось прочитать ${file.name}`);
  const img = new Image();
  img.src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("Ошибка чтения изображения"));
    reader.readAsDataURL(file);
  });
  await img.decode();
  if (img.naturalWidth !== img.naturalHeight)
    throw Error(`Нужно квадратное изображение: ${file.name}`);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height =
    file.type === "image/svg+xml" ? max : Math.min(max, img.naturalWidth);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
export async function importImages(
  files: File[],
  pieces: boolean,
): Promise<Partial<Appearance>> {
  if (!pieces)
    return { board: "custom", ownBoard: await raster(files[0], 800) };
  const ownPieces: Record<string, string> = {};
  for (const key of keys) {
    const file = files.find(
      (f) => f.name.split(".")[0].toLowerCase() === key.toLowerCase(),
    );
    if (!file)
      throw Error(
        `Выбери 12 файлов фигур: ${keys.join(", ")}. Не найден ${key}.`,
      );
    ownPieces[key] = await raster(file, 256);
  }
  return { pieces: "custom", ownPieces };
}
