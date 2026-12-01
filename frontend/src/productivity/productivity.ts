// Rules for the Coding card (2-09). Pure functions, no React, so they're easy
// to test.
import type { DashboardRange } from "../leetcode/dashboardService";

export type DateKey = string; // "YYYY-MM-DD", a UTC calendar day

export type ProductivityDay = {
  date: DateKey;
  githubCommits: number;
  ideSeconds: number;
};

const DAY_MS = 86_400_000;

function toKey(ms: number): DateKey {
  return new Date(ms).toISOString().slice(0, 10);
}

// The days the server counts for a range, oldest first. Same rules as the
// API: "week" = Monday 00:00 UTC through Sunday (the leaderboard week),
// "30d" = today and the 29 days before it. The week includes days that
// haven't happened yet, so the chart always has seven slots.
export function rangeDays(range: DashboardRange, now: Date): DateKey[] {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  let start: number;
  let count: number;
  if (range === "week") {
    // getUTCDay: Sunday = 0. Days since Monday: Mon 0 … Sun 6.
    start = today - ((now.getUTCDay() + 6) % 7) * DAY_MS;
    count = 7;
  } else {
    start = today - 29 * DAY_MS;
    count = 30;
  }
  return Array.from({ length: count }, (_, i) => toKey(start + i * DAY_MS));
}

// The API leaves out days with nothing recorded. Put them back as zeros so
// the chart has one bar per day and gaps look like gaps.
export function fillDays(
  keys: DateKey[],
  days: ProductivityDay[],
): ProductivityDay[] {
  const byDate = new Map(days.map((d) => [d.date, d]));
  return keys.map(
    (date) => byDate.get(date) ?? { date, githubCommits: 0, ideSeconds: 0 },
  );
}

// "2h 05m", "45m", "0m". Under a minute but not zero shows "<1m" so a short
// session doesn't look like nothing.
export function formatDuration(seconds: number): string {
  if (seconds > 0 && seconds < 60) return "<1m";
  const minutes = Math.floor(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

// The top of the chart: the busiest day rounded up to a whole hour, at least
// 1h, so a 20-minute day doesn't fill the whole chart.
export function chartMaxHours(days: ProductivityDay[]): number {
  const most = Math.max(0, ...days.map((d) => d.ideSeconds));
  return Math.max(1, Math.ceil(most / 3600));
}

// Bar height as a percent of the chart. A day with any time gets at least a
// sliver, so it never looks the same as a zero day.
export function barPercent(seconds: number, maxHours: number): number {
  if (seconds <= 0) return 0;
  return Math.max(3, Math.min(100, (seconds / (maxHours * 3600)) * 100));
}

// "M", "T"… for the week; for 30 days only every 7th bar gets a date
// ("Nov 3") so the labels don't pile up. Counted back from today, so today
// always has a label.
export function barLabel(
  date: DateKey,
  index: number,
  count: number,
): string | null {
  const d = new Date(`${date}T00:00:00Z`);
  if (count === 7) {
    return d.toLocaleDateString(undefined, {
      weekday: "narrow",
      timeZone: "UTC",
    });
  }
  if ((count - 1 - index) % 7 !== 0) return null;
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// Full name for screen readers and the hover tooltip: "Monday, Dec 1".
export function longDate(date: DateKey): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
