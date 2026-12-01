// Past weekly leaderboards (2-16). The server saves each week's final
// standings when it locks on Sunday 23:59 UTC; these read them back.
import type { LeaderboardEntry } from "./leaderboardService";
import { apiFetch } from "./apiClient";

export type ArchivedWeek = { weekStart: string; lockedAt: string };

// global = everyone; friends = you + people you follow now, ranked again
// among yourselves; group = one league you were in that week (or are in now).
export type ArchiveBoard =
  { scope: "global" } | { scope: "friends" } | { scope: "group"; id: string };

export type ArchivedBoard = {
  weekStart: string;
  lockedAt: string;
  leagues: { id: string; name: string }[]; // ones you can open this week
  entries: LeaderboardEntry[]; // the full final standings
  you: LeaderboardEntry | null;
};

// Newest first.
export async function getArchivedWeeks(): Promise<ArchivedWeek[]> {
  const { weeks } = await apiFetch<{ weeks: ArchivedWeek[] }>(
    "/leaderboard/weeks",
  );
  return weeks;
}

export function getArchivedBoard(
  weekStart: string,
  board: ArchiveBoard,
): Promise<ArchivedBoard> {
  const query =
    board.scope === "group"
      ? `scope=group&group=${encodeURIComponent(board.id)}`
      : `scope=${board.scope}`;
  return apiFetch(`/leaderboard/weeks/${weekStart}?${query}`);
}

// "Nov 23 – 29", or "Nov 30 – Dec 6" across months, plus the year when it
// isn't this year. Weeks are Monday–Sunday in UTC, like the leaderboard.
export function weekLabel(weekStart: string, now = new Date()): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(start.getTime() + 6 * 86_400_000);
  const fmt = (d: Date, opts: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString(undefined, { timeZone: "UTC", ...opts });
  const startText = fmt(start, { month: "short", day: "numeric" });
  const endText =
    end.getUTCMonth() === start.getUTCMonth()
      ? fmt(end, { day: "numeric" })
      : fmt(end, { month: "short", day: "numeric" });
  const year =
    end.getUTCFullYear() !== now.getUTCFullYear()
      ? `, ${end.getUTCFullYear()}`
      : "";
  return `${startText} – ${endText}${year}`;
}
