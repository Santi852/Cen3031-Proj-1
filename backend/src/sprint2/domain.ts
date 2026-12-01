import { ApiError } from "../leetcode.js";

export const DEFAULT_BADGE = {
  pattern: "solid",
  primary: "purple",
  secondary: "white",
};
const patterns = [
  "solid",
  "border",
  "half-h",
  "half-v",
  "band-h",
  "band-v",
  "hoops",
  "stripes",
  "quarters",
  "checks",
  "cross",
  "saltire",
  "sash",
];
const colors = [
  "purple",
  "navy",
  "sky",
  "green",
  "gold",
  "orange",
  "red",
  "maroon",
  "silver",
  "white",
  "black",
];
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ApiError(400, "invalid", "Expected an object.");
  return value as Record<string, unknown>;
}
export function parseBadge(value: unknown) {
  const b = object(value);
  if (
    typeof b.pattern !== "string" ||
    !patterns.includes(b.pattern) ||
    typeof b.primary !== "string" ||
    !colors.includes(b.primary) ||
    typeof b.secondary !== "string" ||
    !colors.includes(b.secondary)
  )
    throw new ApiError(
      400,
      "invalid",
      "Choose a supported badge pattern and colors.",
    );
  return {
    pattern: b.pattern as string,
    primary: b.primary as string,
    secondary: b.secondary as string,
  };
}
export function parseGoal(value: unknown) {
  const g = object(value);
  const count = (v: unknown, min: number) =>
    typeof v === "number" && Number.isInteger(v) && v >= min && v <= 100;
  if (!count(g.total, 1))
    throw new ApiError(
      400,
      "invalid",
      "Total must be a whole number from 1 to 100.",
    );
  const goal = {
    total: g.total as number,
    easy: null as number | null,
    medium: null as number | null,
    hard: null as number | null,
  };
  for (const d of ["easy", "medium", "hard"] as const) {
    const n = g[d];
    if (n == null || n === 0) continue;
    if (!count(n, 1))
      throw new ApiError(
        400,
        "invalid",
        "Difficulty targets must be whole numbers from 0 to 100.",
      );
    goal[d] = n as number;
  }
  if ((goal.easy ?? 0) + (goal.medium ?? 0) + (goal.hard ?? 0) > goal.total)
    throw new ApiError(
      400,
      "invalid",
      "Difficulty targets cannot add up to more than the total.",
    );
  return goal;
}
export function timeZone(value: unknown): string {
  if (typeof value !== "string" || value.length > 100)
    throw new ApiError(400, "invalid", "Choose a valid IANA timezone.");
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: value,
    }).resolvedOptions().timeZone;
  } catch {
    throw new ApiError(400, "invalid", "Choose a valid IANA timezone.");
  }
}
export function dateKey(now: Date, tz: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
export function addDays(day: string, n: number) {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekOf(day: string) {
  return addDays(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
}
export function activity(
  counts: Map<string, number>,
  today: string,
  trackedSince: string | null,
) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    return { date, count: counts.get(date) ?? 0 };
  });
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(weekOf(today), i);
    return { date, count: date > today ? 0 : (counts.get(date) ?? 0) };
  });
  const active = new Set(
    [...counts].filter(([d, n]) => n > 0 && d <= today).map(([d]) => d),
  );
  const weeks = new Set([...active].map(weekOf));
  const streak = (set: Set<string>, end: string, step: number) => {
    let d = set.has(end) ? end : addDays(end, -step);
    let n = 0;
    while (set.has(d)) {
      n++;
      d = addDays(d, -step);
    }
    return n;
  };
  return {
    today,
    days,
    weekDays,
    dailyStreak: streak(active, today, 1),
    weeklyStreak: streak(weeks, weekOf(today), 7),
    trackedSince,
    historyComplete: false,
  };
}
