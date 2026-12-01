import { expect, it, vi } from "vitest";
import { createWakaTimeCollector } from "./wakaTimeCollector.js";

const now = new Date("2026-12-01T03:00:00Z");

it("reads coding time and language totals with a token in the authorization header", async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      data: [
        {
          range: { date: "2026-11-30" },
          grand_total: { total_seconds: 91.6 },
          languages: [{ name: "TypeScript", total_seconds: 91.6 }],
        },
      ],
    }),
  );
  const collect = createWakaTimeCollector(request);
  expect(await collect("private-token", "", "", now)).toEqual([
    {
      date: "2026-11-30",
      total: 92,
      languages: [{ name: "TypeScript", seconds: 92 }],
    },
    { date: "2026-12-01", total: 0, languages: [] },
  ]);
  const [url, init] = request.mock.calls[0] ?? [];
  expect(String(url)).toContain("timezone=UTC");
  expect(String(url)).not.toContain("private-token");
  expect(new Headers(init?.headers).get("authorization")).toBe(
    "Bearer private-token",
  );
});

it("rejects unreadable tokens and avoids replacing data with invalid summaries", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json({ data: [{ range: { date: "2026-11-30" } }] }),
    );
  const collect = createWakaTimeCollector(request);
  await expect(collect("token", "", "", now)).rejects.toMatchObject({
    kind: "stale",
  });
  await expect(collect("token", "", "", now)).rejects.toMatchObject({
    kind: "unavailable",
  });
});
