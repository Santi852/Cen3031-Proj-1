import { ApiError } from "../leetcode.js";

export type ProductivityDay = {
  date: string;
  total: number;
  languages?: { name: string; seconds: number }[];
};

export function activityDates(now: Date): [string, string] {
  const yesterday = new Date(now.getTime() - 86_400_000);
  return [yesterday.toISOString().slice(0, 10), now.toISOString().slice(0, 10)];
}

export function providerUnavailable(name: string, response?: Response) {
  const retryAfter = response?.headers.get("retry-after");
  const reset = response?.headers.get("x-ratelimit-reset");
  const next = retryAfter
    ? /^\d+$/.test(retryAfter)
      ? Date.now() + Number(retryAfter) * 1000
      : Date.parse(retryAfter)
    : reset && response?.headers.get("x-ratelimit-remaining") === "0"
      ? Number(reset) * 1000
      : 0;
  const minutes = Math.ceil((next - Date.now()) / 60000);
  return new ApiError(
    503,
    "unavailable",
    `${name} is unavailable. Saved activity has been kept.`,
    Number.isSafeInteger(minutes) && minutes > 0 ? minutes : 0,
  );
}
