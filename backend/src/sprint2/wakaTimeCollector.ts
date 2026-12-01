import { ApiError } from "../leetcode.js";
import {
  activityDates,
  providerUnavailable,
  type ProductivityDay,
} from "./providerActivity.js";

function seconds(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 2147483647
  )
    throw providerUnavailable("WakaTime");
  return Math.round(value);
}

export function createWakaTimeCollector(request: typeof fetch = fetch) {
  return async function collect(
    token: string,
    _account: string,
    _key: string,
    now: Date,
  ) {
    const [start, end] = activityDates(now);
    const url = new URL(
      "https://api.wakatime.com/api/v1/users/current/summaries",
    );
    url.search = new URLSearchParams({
      start,
      end,
      timezone: "UTC",
    }).toString();
    const response = await request(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    }).catch(() => {
      throw providerUnavailable("WakaTime");
    });
    if (response.status === 401 || response.status === 403)
      throw new ApiError(
        409,
        "stale",
        "Use a WakaTime token that can read coding summaries.",
      );
    if (!response.ok) throw providerUnavailable("WakaTime", response);
    const body = (await response.json().catch(() => null)) as {
      data?: unknown;
    } | null;
    if (!Array.isArray(body?.data)) throw providerUnavailable("WakaTime");

    const rows = new Map<string, ProductivityDay>();
    for (const item of body.data) {
      const date: unknown = item?.range?.date;
      if (
        (date !== start && date !== end) ||
        rows.has(date) ||
        !Array.isArray(item.languages)
      )
        throw providerUnavailable("WakaTime");
      const languages = item.languages.map(
        (language: { name?: unknown; total_seconds?: unknown } | null) => {
          if (
            typeof language?.name !== "string" ||
            !language.name.trim() ||
            language.name.length > 100
          )
            throw providerUnavailable("WakaTime");
          return {
            name: language.name,
            seconds: seconds(language.total_seconds),
          };
        },
      );
      rows.set(date, {
        date,
        total: seconds(item.grand_total?.total_seconds),
        languages,
      });
    }
    return [start, end].map(
      (date) => rows.get(date) ?? { date, total: 0, languages: [] },
    );
  };
}
