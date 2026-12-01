import { expect, it, vi } from "vitest";
import { createGithubCollector } from "./githubCollector.js";

it("counts unique public commits by UTC day and reuses conditional responses", async () => {
  const tagged = (body: unknown, tag: string, link = "") =>
    Response.json(body, { headers: { ETag: tag, Link: link } });
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      tagged(
        [
          { id: 100, private: false },
          { id: 200, private: true },
        ],
        '"repos"',
      ),
    )
    .mockResolvedValueOnce(
      tagged(
        [
          {
            sha: "one",
            commit: { committer: { date: "2026-11-30T23:30:00Z" } },
          },
        ],
        '"commits"',
        '<https://api.github.com/repositories/100/commits?page=2>; rel="next"',
      ),
    )
    .mockResolvedValueOnce(
      tagged(
        [
          {
            sha: "one",
            commit: { committer: { date: "2026-11-30T23:30:00Z" } },
          },
          {
            sha: "two",
            commit: { committer: { date: "2026-12-01T04:00:00Z" } },
          },
        ],
        '"more"',
      ),
    )
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }))
    .mockResolvedValueOnce(new Response(null, { status: 304 }));
  const collect = createGithubCollector(request);
  const now = new Date("2026-12-01T05:00:00Z");
  const days = [
    { date: "2026-11-30", total: 1 },
    { date: "2026-12-01", total: 1 },
  ];
  expect(await collect("token", "someone", "connection", now)).toEqual(days);
  expect(await collect("token", "someone", "connection", now)).toEqual(days);
  expect(
    request.mock.calls
      .map(([url]) => String(url))
      .every((url) => !url.includes("/repositories/200/")),
  ).toBe(true);
  expect(
    new Headers(request.mock.calls[3]?.[1]?.headers).get("If-None-Match"),
  ).toBe('"repos"');
  expect(
    new Headers(request.mock.calls[4]?.[1]?.headers).get("If-None-Match"),
  ).toBe('"commits"');
  expect(
    new Headers(request.mock.calls[5]?.[1]?.headers).get("If-None-Match"),
  ).toBe('"more"');
});

it("does not follow pagination links to another host", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json([], {
      headers: { Link: '<https://other.example/repos?page=2>; rel="next"' },
    }),
  );
  const collect = createGithubCollector(request);
  await expect(
    collect("token", "someone", "connection", new Date()),
  ).rejects.toMatchObject({ kind: "unavailable" });
  expect(request).toHaveBeenCalledTimes(1);
});
