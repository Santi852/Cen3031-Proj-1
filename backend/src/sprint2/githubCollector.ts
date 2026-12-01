import { ApiError } from "../leetcode.js";
import { activityDates, providerUnavailable } from "./providerActivity.js";

const origin = "https://api.github.com";
type Page = { items: unknown[]; next: string | undefined; etag: string };

export function createGithubCollector(request: typeof fetch = fetch) {
  const cache = new Map<string, Page>();

  async function list(
    url: URL,
    token: string,
    key: string,
    signal: AbortSignal,
  ) {
    const path = url.pathname;
    const items: unknown[] = [];
    for (let page = 0; page < 30; page++) {
      if (
        url.origin !== origin ||
        url.pathname !== path ||
        url.username ||
        url.password
      )
        throw providerUnavailable("GitHub");
      const cacheKey = key + ":" + url.href;
      const saved = cache.get(cacheKey);
      const headers = new Headers({
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "StackSprint",
      });
      if (saved) headers.set("If-None-Match", saved.etag);
      const response = await request(url, {
        headers,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      }).catch(() => {
        throw providerUnavailable("GitHub");
      });
      if (response.status === 401)
        throw new ApiError(
          409,
          "stale",
          "Reconnect GitHub to continue syncing.",
        );
      if (response.status === 409 && path.endsWith("/commits")) return items;

      let current = saved;
      if (response.status !== 304 || !saved) {
        if (!response.ok) throw providerUnavailable("GitHub", response);
        const body: unknown = await response.json().catch(() => null);
        if (!Array.isArray(body)) throw providerUnavailable("GitHub");
        current = {
          items: body,
          next: response.headers
            .get("link")
            ?.match(/<([^>]+)>;\s*rel="next"/)?.[1],
          etag: response.headers.get("etag") ?? "",
        };
        if (current.etag) {
          cache.set(cacheKey, current);
          if (cache.size > 128) {
            const oldest = cache.keys().next().value;
            if (oldest) cache.delete(oldest);
          }
        } else {
          cache.delete(cacheKey);
        }
      }
      if (!current) throw providerUnavailable("GitHub");
      items.push(...current.items);
      if (!current.next) return items;
      try {
        url = new URL(current.next);
      } catch {
        throw providerUnavailable("GitHub");
      }
    }
    throw providerUnavailable("GitHub");
  }

  return async function collect(
    token: string,
    login: string,
    key: string,
    now: Date,
  ) {
    const [start, end] = activityDates(now);
    const signal = AbortSignal.timeout(60_000);
    const repositories = new URL(
      "/user/repos?visibility=public&per_page=100",
      origin,
    );
    const days = new Map([
      [start, new Set<string>()],
      [end, new Set<string>()],
    ]);
    for (const value of await list(repositories, token, key, signal)) {
      const repo = value as { private?: unknown; id?: unknown } | null;
      if (repo?.private !== false) continue;
      if (
        typeof repo.id !== "number" ||
        !Number.isSafeInteger(repo.id) ||
        repo.id <= 0
      )
        throw providerUnavailable("GitHub");
      const url = new URL(`/repositories/${repo.id}/commits`, origin);
      url.search = new URLSearchParams({
        author: login,
        since: `${start}T00:00:00Z`,
        until: `${end}T23:59:59Z`,
        per_page: "100",
      }).toString();
      for (const value of await list(url, token, key, signal)) {
        const item = value as {
          sha?: unknown;
          commit?: { committer?: { date?: unknown } };
        } | null;
        const date = item?.commit?.committer?.date;
        if (
          typeof item?.sha !== "string" ||
          typeof date !== "string" ||
          !Number.isFinite(Date.parse(date))
        )
          throw providerUnavailable("GitHub");
        days.get(new Date(date).toISOString().slice(0, 10))?.add(item.sha);
      }
    }
    return [...days].map(([date, commits]) => ({ date, total: commits.size }));
  };
}
