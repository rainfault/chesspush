import { BoardSession } from "../chess/BoardSession";
import type { Prompt } from "./api";

export const reasons: Record<string, string> = {
  threat: "Не заметил угрозу",
  candidate: "Не рассмотрел ход",
  reply: "Пропустил ответ",
  depth: "Не досчитал вариант",
  evaluation: "Неверно оценил итог",
  plan: "Не понимал план",
  memory: "Забыл подготовку",
  rush: "Поспешил",
  time: "Не хватило времени",
  other: "Другое",
};
export const verdicts: Record<string, string> = {
  correct: "Верно",
  wrong: "Ошибка",
  unknown: "Без оценки",
  assisted: "С помощью",
  timeout: "Время вышло",
};
export const modes = {
  move: "Найти ход",
  calculation: "Расчёт",
  refutation: "Опровержение",
};
export const outcomes = {
  white: "Лучше у белых",
  equal: "Равенство",
  black: "Лучше у чёрных",
};
export const phases: Record<string, string> = {
  opening: "Дебют",
  middlegame: "Миттельшпиль",
  endgame: "Эндшпиль",
};
export const stamp = (ms: number) =>
  new Date(ms).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function control(key: string) {
  const [secs, inc] = key.split("+");
  const base = Number(secs);
  return key === "unknown"
    ? "—"
    : `${base % 60 === 0 ? base / 60 : clock(base)}+${inc}`;
}
export function boardFor(prompt: Prompt, moves: string[] = []) {
  const session = new BoardSession();
  if (moves.length)
    session.loadPgn(`[FEN "${prompt.fen}"]\n\n${moves.join(" ")}`);
  else session.loadFen(prompt.fen);
  session.orientation = prompt.side;
  return session;
}
