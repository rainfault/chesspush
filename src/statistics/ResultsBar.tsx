import { licon, type LiconKey } from "../../public/lichess/licon";
import { number } from "./format";

export const icon = (key: LiconKey, size = 16) => (
  <i className="stat-icon" aria-hidden style={{ fontSize: size }}>
    {licon[key]}
  </i>
);
export const percent = (value: number | null) =>
  value == null ? "—" : `${number(value)}%`;
export function Side({ color }: { color: string }) {
  const title = color === "black" ? "Чёрными" : "Белыми";
  return (
    <span
      className={`stat-side ${color}`}
      role="img"
      title={title}
      aria-label={title}
    />
  );
}
export function ResultsBar({
  result,
}: {
  result: { wins: number; draws: number; losses: number };
}) {
  const { wins, draws, losses } = result;
  const total = wins + draws + losses;
  const label = `Победы: ${wins} · Ничьи: ${draws} · Поражения: ${losses}`;
  if (!total) return null;
  return (
    <span className="stat-bar" role="img" title={label} aria-label={label}>
      {[wins, draws, losses].map((n, i) => (
        <span key={i} style={{ flexGrow: n }}>
          {n / total >= 0.17 ? number(n) : ""}
        </span>
      ))}
    </span>
  );
}
