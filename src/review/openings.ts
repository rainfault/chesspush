import type { ReviewFilter } from "./api";

export interface Opening {
  eco: string;
  name: string;
  pgn: string;
}
export interface Filters {
  account?: string;
  query: string;
  opening?: Opening;
  color: string;
  speed: string;
  tag: string;
  from: string;
  to: string;
  tab: number;
}
export const defaults: Filters = {
  query: "",
  color: "",
  speed: "",
  tag: "",
  from: "",
  to: "",
  tab: 0,
};
const key = "chesspush.review.filters.v2";
export function loadFilters(): Filters {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return defaults;
  }
}
export function storeFilters(value: Filters) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
const families: Record<string, string> = {
  "Sicilian Defense": "Сицилианская защита",
  "Ruy Lopez": "Испанская партия",
  "Italian Game": "Итальянская партия",
  "French Defense": "Французская защита",
  "Caro-Kann Defense": "Защита Каро-Канн",
  "Philidor Defense": "Защита Филидора",
  "Scandinavian Defense": "Скандинавская защита",
  "Queen's Gambit": "Ферзевый гамбит",
  "Queen's Gambit Declined": "Отказанный ферзевый гамбит",
  "Queen's Gambit Accepted": "Принятый ферзевый гамбит",
  "King's Gambit": "Королевский гамбит",
  "King's Indian Defense": "Староиндийская защита",
  "Nimzo-Indian Defense": "Защита Нимцовича",
  "Queen's Indian Defense": "Новоиндийская защита",
  "English Opening": "Английское начало",
  "Scotch Game": "Шотландская партия",
  "Slav Defense": "Славянская защита",
  "Semi-Slav Defense": "Полуславянская защита",
  "Dutch Defense": "Голландская защита",
  "Petrov's Defense": "Русская партия",
  "Pirc Defense": "Защита Пирца-Уфимцева",
  "Grünfeld Defense": "Защита Грюнфельда",
  "Alekhine Defense": "Защита Алехина",
  "Vienna Game": "Венская партия",
  "Catalan Opening": "Каталонское начало",
  "London System": "Лондонская система",
  "King's Pawn Game": "Дебют королевской пешки",
  "Queen's Pawn Game": "Дебют ферзевой пешки",
  "Four Knights Game": "Дебют четырёх коней",
  "Modern Defense": "Современная защита",
  "Réti Opening": "Дебют Рети",
  "Benoni Defense": "Защита Бенони",
};
const variations: Record<string, string> = {
  "Najdorf Variation": "Вариант Найдорфа",
  "Dragon Variation": "Вариант дракона",
  "Accelerated Dragon": "Ускоренный дракон",
  Closed: "Закрытый вариант",
  "Alapin Variation": "Вариант Алапина",
  "Classical Variation": "Классический вариант",
  "Berlin Defense": "Берлинская защита",
  "London System": "Лондонская система",
  "Exchange Variation": "Разменный вариант",
  "Advance Variation": "Вариант продвижения",
  "Two Knights Defense": "Защита двух коней",
  "Scheveningen Variation": "Схевенингенский вариант",
  "Sveshnikov Variation": "Вариант Свешникова",
};
export function openingName(name: string) {
  const [family, ...suffix] = name.split(": ");
  return [
    families[family] ?? family,
    ...suffix.map((s) =>
      s
        .split(", ")
        .map((k) => variations[k] ?? k)
        .join(", "),
    ),
  ].join(": ");
}
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zа-я0-9]/g, "");
const moves = (pgn: string) => normalize(pgn.replace(/\d+\./g, ""));
export function catalogue<T extends Opening>(data: T[]) {
  return data
    .map((op) => ({
      op,
      search: [op.name, openingName(op.name), op.eco, op.pgn].map(normalize),
      moves: moves(op.pgn),
    }))
    .sort((a, b) => a.moves.length - b.moves.length);
}
export function matchOpenings<T extends Opening>(
  data: ReturnType<typeof catalogue<T>>,
  q: string,
) {
  const query = normalize(q),
    san = moves(q);
  return data
    .filter(
      (d) =>
        !query ||
        d.search.some((s) => s.includes(query)) ||
        (san && d.moves.includes(san)),
    )
    .map((d) => d.op);
}
export function reviewFilter(
  f: Filters,
  matches: Opening[],
  offset: number,
  limit: number,
): ReviewFilter {
  return {
    account_id: f.account,
    offset,
    limit,
    openings:
      f.query && !f.opening
        ? [...new Set(matches.map((m) => m.name))]
        : undefined,
    opening_pgn: f.opening?.pgn,
    tag: f.tag || null,
    color: f.color || null,
    speed: f.speed || null,
    since_ms: f.from ? new Date(`${f.from}T00:00:00`).getTime() : null,
    until_ms: f.to ? new Date(`${f.to}T23:59:59.999`).getTime() : null,
    reviewed: f.tab === 2 ? true : null,
    in_progress: f.tab === 1,
  };
}
