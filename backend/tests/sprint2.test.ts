import "dotenv/config";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Pool, Client } from "pg";
import { runner } from "node-pg-migrate";
import { beforeAll, beforeEach, afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createTokenService } from "../src/auth/tokens.js";
import { createSecretBox } from "../src/sprint2/secrets.js";
import {
  saveConnection,
  saveProductivityTotals,
} from "../src/sprint2/connections.js";
import { transaction } from "../src/sprint2/db.js";
const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL required.");
const schema = `sprint2_${randomUUID().replaceAll("-", "")}`;
const admin = new Client({ connectionString: url });
const db = new Pool({
  connectionString: url,
  options: `-c search_path=${schema}`,
});
const secret = `test-only-${randomUUID()}-${randomUUID()}`,
  key = randomBytes(32).toString("base64"),
  box = createSecretBox(key);
let now = new Date("2026-11-29T12:00:00Z"),
  server: Server,
  base: string;
let ids: [string, string, string], tokens: string[];
const providerFetch = vi.fn<typeof fetch>();
type Body = {
  id: string;
  joinCode: string;
  url: string;
  members: {
    userId: string;
    rank: number;
    points: number;
    badge: { pattern: string };
  }[];
  days: { date: string; count: number }[];
  dailyStreak: number;
  weeklyStreak: number;
  votes: number;
  voted: boolean;
  lastSyncedAt: string;
  leetcode: { counts: { easy: number; medium: number; hard: number } };
  connections: { status: string }[];
  top: { userId: string }[];
  followingCount: number;
  you: { streak: number };
  trackedSince: string | null;
};
async function data<T = Body>(r: Response): Promise<T> {
  return r.json() as Promise<T>;
}
async function call(path: string, method = "GET", body?: unknown, who = 0) {
  return fetch(base + "/api" + path, {
    method,
    headers: {
      Authorization: `Bearer ${tokens[who] ?? "invalid"}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function solve(
  user: number,
  slug: string,
  at = "2026-11-28T12:00:00Z",
  difficulty = "easy",
) {
  const p = (
    await db.query(
      "INSERT INTO problems(slug,title,difficulty) VALUES($1,$1,$2) ON CONFLICT(slug) DO UPDATE SET title=EXCLUDED.title RETURNING id",
      [slug, difficulty],
    )
  ).rows[0].id;
  await db.query(
    `INSERT INTO submissions(user_id,problem_id,first_solved_at,verified_at,source) VALUES($1,$2,$3,$4,'leetcode') ON CONFLICT(user_id,problem_id) DO UPDATE SET first_solved_at=LEAST(submissions.first_solved_at,EXCLUDED.first_solved_at)`,
    [ids[user], p, at, now],
  );
  await db.query(
    "INSERT INTO discussion_unlocks(user_id,problem_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [ids[user], p],
  );
  return p;
}
const draft = {
  title: "Solution",
  code: "return 1",
  language: "python",
  timeComplexity: "O(n)",
  spaceComplexity: "O(1)",
  comment: "Explanation",
};
beforeAll(async () => {
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await runner({
    dbClient: admin,
    dir: fileURLToPath(new URL("../migrations", import.meta.url)),
    direction: "up",
    schema,
    migrationsSchema: schema,
    migrationsTable: "pgmigrations",
    advisoryLockMode: "wait",
    log: () => undefined,
  });
  server = createApp({
    database: db,
    jwtSecret: secret,
    connectionEncryptionKey: key,
    github: {
      clientId: "test-client",
      clientSecret: "test-client-secret",
      redirectUri: "http://localhost:5173/api/connections/github/callback",
    },
    providerFetch,
    now: () => now,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 30000);
beforeEach(async () => {
  await db.query("TRUNCATE users,problems CASCADE");
  now = new Date("2026-11-29T12:00:00Z");
  providerFetch.mockReset();
  ids = (
    await db.query(
      "INSERT INTO users(email,password_hash) VALUES('one@example.com','test'),('two@example.com','test'),('three@example.com','test') RETURNING id",
    )
  ).rows.map((r) => r.id) as [string, string, string];
  tokens = await Promise.all(
    ids.map((id) => createTokenService(secret).issue(id)),
  );
  for (let i = 0; i < 3; i++)
    await db.query(
      "INSERT INTO leetcode_accounts(user_id,username) VALUES($1,$2)",
      [ids[i], ["one", "two", "three"][i]],
    );
});
afterAll(async () => {
  if (server)
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  await db.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
});
it("requires authentication on every new surface", async () => {
  for (const path of [
    "/me/goal",
    "/me/badge",
    "/me/timezone",
    "/groups",
    "/friends",
    "/friends/followers",
    "/friends/streaks",
    "/dashboard/activity",
    "/dashboard/productivity",
    "/connections",
  ])
    expect((await call(path, "GET", undefined, 99)).status).toBe(401);
});
it("persists goals, validates totals, ignores body identities, and isolates users", async () => {
  expect((await call("/me/goal")).status).toBe(204);
  const goal = { total: 5, easy: null, medium: 2, hard: 1 };
  expect(
    (await call("/me/goal", "PUT", { ...goal, userId: ids[1] })).status,
  ).toBe(200);
  expect(await data(await call("/me/goal"))).toEqual(goal);
  expect((await call("/me/goal", "GET", undefined, 1)).status).toBe(204);
  for (const invalid of [
    { total: 0 },
    { total: 5, medium: 6 },
    { total: 2.5 },
    { total: 5, easy: -1 },
  ])
    expect((await call("/me/goal", "PUT", invalid)).status).toBe(400);
  expect((await call("/me/goal", "DELETE")).status).toBe(204);
  expect((await call("/me/goal")).status).toBe(204);
});
it("persists allowed badges and shows them on global and group rankings", async () => {
  const badge = { pattern: "stripes", primary: "navy", secondary: "gold" };
  expect((await call("/me/badge", "PUT", badge)).status).toBe(200);
  expect(await data(await call("/me/badge"))).toEqual(badge);
  expect(
    await data(await call("/me/badge", "GET", undefined, 1)),
  ).toMatchObject({ pattern: "solid" });
  expect(
    (await call("/me/badge", "PUT", { ...badge, primary: "constructor" }))
      .status,
  ).toBe(400);
  const global = await data<{ top: { userId: string; badge: unknown }[] }>(
    await call("/leaderboard"),
  );
  expect(global.top.find((r) => r.userId === ids[0])?.badge).toEqual(badge);
  const group = await data(await call("/groups", "POST", { name: "Team" }));
  expect(group.members[0]!.badge).toEqual(badge);
});
it("restricts group details/rankings, rotates codes, and serializes duplicate joins", async () => {
  const group = await data(
    await call("/groups", "POST", { name: "Study group" }),
  );
  expect((await call(`/groups/${group.id}`, "GET", undefined, 1)).status).toBe(
    404,
  );
  expect(
    (await call(`/groups/${group.id}/leaderboard`, "GET", undefined, 1)).status,
  ).toBe(404);
  const joins = await Promise.all([
    call("/groups/join", "POST", { code: group.joinCode.toLowerCase() }, 1),
    call("/groups/join", "POST", { code: group.joinCode }, 1),
  ]);
  expect(joins.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    (await call(`/groups/${group.id}/code`, "POST", undefined, 1)).status,
  ).toBe(403);
  const next = await data(await call(`/groups/${group.id}/code`, "POST"));
  expect(next.joinCode).not.toBe(group.joinCode);
  expect(
    (await call("/groups/join", "POST", { code: group.joinCode }, 2)).status,
  ).toBe(404);
  expect(
    (await call("/groups/join", "POST", { code: next.joinCode }, 2)).status,
  ).toBe(200);
});
it("retains every membership interval, recalculates ranks, and transfers creator on leave", async () => {
  const group = await data(await call("/groups", "POST", { name: "Team" }));
  await call("/groups/join", "POST", { code: group.joinCode }, 1);
  await db.query(
    "INSERT INTO weekly_scores(user_id,week_start,points,score_reached_at) VALUES($1,'2026-11-23',5,'2026-11-24T12:00:00Z'),($2,'2026-11-23',3,'2026-11-25T12:00:00Z')",
    [ids[0], ids[1]],
  );
  expect(
    (await data(await call(`/groups/${group.id}`))).members.map(
      (r) => r.points,
    ),
  ).toEqual([5, 3]);
  expect((await call(`/groups/${group.id}/leave`, "POST")).status).toBe(204);
  const remaining = await data(
    await call(`/groups/${group.id}`, "GET", undefined, 1),
  );
  expect(remaining.members[0]!.rank).toBe(1);
  expect(
    (await call(`/groups/${group.id}/code`, "POST", undefined, 1)).status,
  ).toBe(200);
  const rotated = await data(
    await call(`/groups/${group.id}`, "GET", undefined, 1),
  );
  await call("/groups/join", "POST", { code: rotated.joinCode });
  expect(
    (
      await db.query(
        "SELECT * FROM group_memberships WHERE group_id=$1 AND user_id=$2",
        [group.id, ids[0]],
      )
    ).rowCount,
  ).toBe(2);
  expect((await call(`/groups/${group.id}/code`, "POST")).status).toBe(403);
});
it("archives empty groups without destroying their history", async () => {
  const group = await data(await call("/groups", "POST", { name: "Solo" }));
  await call(`/groups/${group.id}/leave`, "POST");
  expect(
    (await call("/groups/join", "POST", { code: group.joinCode }, 1)).status,
  ).toBe(404);
  expect(
    (
      await db.query("SELECT * FROM group_memberships WHERE group_id=$1", [
        group.id,
      ])
    ).rowCount,
  ).toBe(1);
});
it("persists one-way follows, rejects self/duplicates, and ranks only followed players", async () => {
  expect((await call("/friends", "POST", { username: "ONE" })).status).toBe(
    400,
  );
  expect((await call("/friends", "POST", { username: "missing" })).status).toBe(
    404,
  );
  expect((await call("/friends", "POST", { username: "TWO" })).status).toBe(
    201,
  );
  expect((await call("/friends", "POST", { username: "two" })).status).toBe(
    409,
  );
  expect(await data(await call("/friends", "GET", undefined, 1))).toEqual([]);
  expect(
    await data(await call("/friends/followers", "GET", undefined, 1)),
  ).toMatchObject([{ userId: ids[0] }]);
  const board = await data(await call("/leaderboard?scope=friends"));
  expect(board.top.map((r) => r.userId).sort()).toEqual(
    [ids[0], ids[1]].sort(),
  );
  await call(`/friends/${ids[1]}`, "DELETE");
  expect((await call(`/friends/${ids[1]}`, "DELETE")).status).toBe(204);
  expect(await data(await call("/friends"))).toEqual([]);
});
it("returns zero-filled activity, local date buckets, late solves and interrupted streaks", async () => {
  expect(await data(await call("/dashboard/activity"))).toMatchObject({
    dailyStreak: 0,
    trackedSince: null,
    historyComplete: false,
  });
  await solve(0, "a", "2026-11-27T12:00:00Z");
  await solve(0, "b", "2026-11-28T12:00:00Z");
  await solve(0, "b", "2026-11-28T14:00:00Z");
  let result = await data(await call("/dashboard/activity"));
  expect(result.days).toHaveLength(7);
  expect(result.dailyStreak).toBe(2);
  expect(result.days[5]!.count).toBe(1);
  await solve(0, "late", "2026-11-26T12:00:00Z");
  expect((await data(await call("/dashboard/activity"))).dailyStreak).toBe(3);
  now = new Date("2026-11-30T00:30:00Z");
  result = await data(await call("/dashboard/activity?tz=America/New_York"));
  expect(result.dailyStreak).toBe(3);
  expect(
    (await data(await call("/dashboard/activity?tz=UTC"))).dailyStreak,
  ).toBe(0);
  expect((await call("/dashboard/activity?tz=invalid")).status).toBe(400);
  expect(
    (await call("/me/timezone", "PUT", { timezone: "America/New_York" }))
      .status,
  ).toBe(200);
  await call("/friends", "POST", { username: "one" }, 1);
  expect(
    (await data(await call("/friends/streaks", "GET", undefined, 1)))
      .followingCount,
  ).toBe(1);
});
it("keeps daily aggregates accurate through repeated and earlier solves and rollback", async () => {
  const p = await solve(0, "medium", "2026-11-28T12:00:00Z", "medium");
  await solve(0, "medium", "2026-11-28T13:00:00Z", "medium");
  expect((await data(await call("/dashboard"))).leetcode.counts).toEqual({
    easy: 0,
    medium: 1,
    hard: 0,
  });
  await solve(0, "medium", "2026-11-22T12:00:00Z", "medium");
  expect((await data(await call("/dashboard"))).leetcode.counts.medium).toBe(0);
  expect(
    (await data(await call("/dashboard?range=30d"))).leetcode.counts.medium,
  ).toBe(1);
  await expect(
    transaction(db, async (c) => {
      await c.query(
        "DELETE FROM submissions WHERE user_id=$1 AND problem_id=$2",
        [ids[0], p],
      );
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(
    (await data(await call("/dashboard?range=30d"))).leetcode.counts.medium,
  ).toBe(1);
  await db.query("DELETE FROM submissions WHERE user_id=$1", [ids[0]]);
  expect(
    (await data(await call("/dashboard?range=30d"))).leetcode.counts.medium,
  ).toBe(0);
});
it("reads precomputed dashboard totals under two seconds with 5000 historical solves", async () => {
  await db.query(
    "INSERT INTO problems(slug,title,difficulty) SELECT 'perf-'||n,'Perf','easy' FROM generate_series(1,5000) n",
  );
  await db.query(
    "INSERT INTO submissions(user_id,problem_id,first_solved_at,verified_at,source) SELECT $1,id,'2026-11-25T12:00:00Z',$2,'leetcode' FROM problems",
    [ids[0], now],
  );
  const started = performance.now();
  const result = await data(await call("/dashboard"));
  const elapsed = performance.now() - started;
  expect(result.leetcode.counts.easy).toBe(5000);
  expect(elapsed).toBeLessThan(2000);
});
it("blocks locked users, self votes, and cross-post replies; toggles votes atomically", async () => {
  await solve(0, "two-sum");
  await solve(1, "two-sum");
  const post = await data(await call("/problems/two-sum/posts", "POST", draft));
  const path = `/problems/two-sum/posts/${post.id}`;
  expect((await call(path + "/vote", "POST")).status).toBe(403);
  for (const [suffix, method, body] of [
    ["/vote", "POST", undefined],
    ["/comments", "GET", undefined],
    ["/comments", "POST", { body: "hello" }],
  ] as const)
    expect((await call(path + suffix, method, body, 2)).status).toBe(403);
  const toggles = await Promise.all([
    call(path + "/vote", "POST", undefined, 1),
    call(path + "/vote", "POST", undefined, 1),
  ]);
  expect(toggles.every((r) => r.status === 200)).toBe(true);
  expect((await data(await call(path))).votes).toBe(0);
  expect(
    (await data(await call(path + "/vote", "POST", undefined, 1))).voted,
  ).toBe(true);
  const parent = await data(
    await call(path + "/comments", "POST", { body: "Question" }, 1),
  );
  const reply = await data(
    await call(path + "/comments", "POST", {
      body: "Answer",
      parentId: parent.id,
    }),
  );
  expect(
    (
      await call(
        path + "/comments",
        "POST",
        { body: "Too deep", parentId: reply.id },
        1,
      )
    ).status,
  ).toBe(400);
  const another = await data(
    await call("/problems/two-sum/posts", "POST", draft),
  );
  expect(
    (
      await call(
        `/problems/two-sum/posts/${another.id}/comments`,
        "POST",
        { body: "Wrong post", parentId: parent.id },
        1,
      )
    ).status,
  ).toBe(404);
  expect((await call(path + "/comments/" + parent.id, "DELETE")).status).toBe(
    403,
  );
  await call(path + "/comments/" + parent.id, "DELETE", undefined, 1);
  expect(await data(await call(path + "/comments"))).toMatchObject([
    { body: "", deleted: true, replies: [{ body: "Answer" }] },
  ]);
});
it("sorts before pagination using votes, newest, and best Big-O with deterministic ties", async () => {
  await solve(0, "two-sum");
  await solve(1, "two-sum");
  const slow = await data(
    await call("/problems/two-sum/posts", "POST", {
      ...draft,
      timeComplexity: "O(n^2)",
    }),
  );
  const fast = await data(
    await call("/problems/two-sum/posts", "POST", {
      ...draft,
      timeComplexity: "O(1)",
    }),
  );
  await db.query(
    "UPDATE posts SET created_at='2026-11-28T12:00:00Z' WHERE id=$1",
    [slow.id],
  );
  await db.query(
    "UPDATE posts SET created_at='2026-11-29T12:00:00Z' WHERE id=$1",
    [fast.id],
  );
  await call(`/problems/two-sum/posts/${slow.id}/vote`, "POST", undefined, 1);
  expect(
    (await data<Body[]>(await call("/problems/two-sum/posts")))[0]!.id,
  ).toBe(slow.id);
  for (const sort of ["newest", "complexity"])
    expect(
      (
        await data<Body[]>(await call("/problems/two-sum/posts?sort=" + sort))
      )[0]!.id,
    ).toBe(fast.id);
  expect(
    (await data<Body[]>(await call("/problems/two-sum/posts?offset=1")))[0]!.id,
  ).toBe(fast.id);
  expect((await call("/problems/two-sum/posts?sort=invalid")).status).toBe(400);
});
async function startOAuth() {
  const r = await call("/connections/github/start", "POST");
  expect(r.status).toBe(200);
  return {
    url: new URL((await data(r)).url),
    cookie: r.headers.get("set-cookie")!.split(";")[0]!,
  };
}
async function callback(state: string, cookie: string) {
  return fetch(
    base + `/api/connections/github/callback?state=${state}&code=test-code`,
    { headers: { Cookie: cookie }, redirect: "manual" },
  );
}
it("does not reconnect an account when disconnect happens during OAuth exchange", async () => {
  const start = await startOAuth();
  let signalStarted!: () => void;
  let releaseExchange!: () => void;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  const released = new Promise<void>((resolve) => {
    releaseExchange = resolve;
  });
  providerFetch
    .mockImplementationOnce(async () => {
      signalStarted();
      await released;
      return Response.json({
        access_token: "test-token",
        token_type: "bearer",
        scope: "",
      });
    })
    .mockResolvedValueOnce(Response.json({ id: 123, login: "one" }));
  const pending = callback(start.url.searchParams.get("state")!, start.cookie);
  await started;
  expect((await call("/connections/github", "DELETE")).status).toBe(204);
  releaseExchange();
  expect((await pending).status).toBe(400);
  expect((await db.query("SELECT * FROM service_connections")).rowCount).toBe(
    0,
  );
});
it("binds OAuth to its browser and user, validates PKCE, encrypts the token, and rejects replay", async () => {
  const start = await startOAuth();
  const state = start.url.searchParams.get("state")!;
  expect(start.url.searchParams.get("scope")).toBe("");
  expect(start.url.searchParams.get("code_challenge_method")).toBe("S256");
  expect((await callback(state, "")).status).toBe(400);
  expect(providerFetch).not.toHaveBeenCalled();
  providerFetch.mockImplementation(async (input, init) => {
    if (String(input).includes("access_token")) {
      const values = new URLSearchParams(String(init?.body));
      expect(
        createHash("sha256")
          .update(values.get("code_verifier")!)
          .digest("base64url"),
      ).toBe(start.url.searchParams.get("code_challenge"));
      return Response.json({
        access_token: "test-provider-token",
        token_type: "bearer",
        scope: "",
      });
    }
    return Response.json({ id: 123, login: "github-one" });
  });
  const r = await callback(state, start.cookie);
  expect(r.status).toBe(302);
  expect(r.headers.get("location")).toBe(
    "http://localhost:5173/profile/connections?github=connected",
  );
  const stored = (
    await db.query("SELECT user_id,token_ciphertext FROM service_connections")
  ).rows[0];
  expect(stored.user_id).toBe(ids[0]);
  expect(stored.token_ciphertext).not.toContain("test-provider-token");
  expect(box.open(stored.token_ciphertext, `${ids[0]}:github`)).toBe(
    "test-provider-token",
  );
  const status = await (await call("/connections")).text();
  expect(status).not.toContain("token");
  expect(status).toContain("github-one");
  expect((await callback(state, start.cookie)).status).toBe(400);
  expect(
    (await data(await call("/connections", "GET", undefined, 1))).connections,
  ).toEqual([]);
});
it("rejects expired OAuth state and broader grants without storing tokens", async () => {
  const start = await startOAuth();
  now = new Date(now.getTime() + 600001);
  expect(
    (await callback(start.url.searchParams.get("state")!, start.cookie)).status,
  ).toBe(400);
  const next = await startOAuth();
  providerFetch.mockResolvedValue(
    Response.json({
      access_token: "wide-token",
      token_type: "bearer",
      scope: "repo",
    }),
  );
  expect(
    (await callback(next.url.searchParams.get("state")!, next.cookie)).status,
  ).toBe(400);
  expect((await db.query("SELECT * FROM service_connections")).rowCount).toBe(
    0,
  );
});
it("saves daily GitHub totals without adding them again after sync", async () => {
  await saveConnection(db, box, ids[0], "github", "one", "test-token");
  providerFetch.mockImplementation(async (url) =>
    String(url).includes("/user/repos")
      ? Response.json([{ id: 100, private: false }])
      : Response.json([
          {
            sha: "unique",
            commit: { committer: { date: "2026-11-29T09:00:00Z" } },
          },
        ]),
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await call("/connections/github/sync", "POST")).status).toBe(204);
  }
  const totals = await db.query(
    "SELECT github_commits FROM daily_totals WHERE user_id=$1 AND day=$2",
    [ids[0], "2026-11-29"],
  );
  expect(totals.rows).toEqual([{ github_commits: 1 }]);
  providerFetch.mockResolvedValue(new Response(null, { status: 401 }));
  expect((await call("/connections/github/sync", "POST")).status).toBe(409);
  expect((await data(await call("/connections"))).connections[0]?.status).toBe(
    "stale",
  );
});

it("validates and stores a WakaTime token without returning it", async () => {
  providerFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect(
    (await call("/connections/wakatime", "PUT", { token: "invalid-token" }))
      .status,
  ).toBe(400);
  expect((await data(await call("/connections"))).connections).toEqual([]);

  providerFetch.mockResolvedValueOnce(
    Response.json({
      data: [
        {
          range: { date: "2026-11-29" },
          grand_total: { total_seconds: 90 },
          languages: [{ name: "TypeScript", total_seconds: 90 }],
        },
      ],
    }),
  );
  const token = "personal-test-token";
  expect((await call("/connections/wakatime", "PUT", { token })).status).toBe(
    204,
  );
  expect(await (await call("/connections")).text()).not.toContain(token);
  const lookup = await db.query(
    "SELECT token_ciphertext FROM service_connections WHERE user_id=$1 AND provider='wakatime'",
    [ids[0]],
  );
  expect(lookup.rows[0]?.token_ciphertext).not.toBe(token);
  const dashboard = await data<{ days: unknown[] }>(
    await call("/dashboard/productivity?range=30d"),
  );
  expect(dashboard.days).toContainEqual({
    date: "2026-11-29",
    githubCommits: 0,
    ideSeconds: 90,
    ideLanguages: [{ name: "TypeScript", seconds: 90 }],
  });
});

it("schedules each connector for six hours and respects provider retry delays", async () => {
  const { createProductivityJob } =
    await import("../src/sprint2/productivityJob.js");
  await saveConnection(db, box, ids[0], "github", "one", "github-test");
  await saveConnection(
    db,
    box,
    ids[0],
    "wakatime",
    "WakaTime",
    "wakatime-test",
  );
  providerFetch
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
    )
    .mockResolvedValueOnce(Response.json({ data: [] }))
    .mockResolvedValueOnce(Response.json([]));
  const run = createProductivityJob(db, box, providerFetch);
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);

  await run(at(0));
  expect(providerFetch).toHaveBeenCalledTimes(2);
  await run(at(1));
  expect(providerFetch).toHaveBeenCalledTimes(2);
  await run(at(2));
  expect(providerFetch).toHaveBeenCalledTimes(3);
  await run(at(359));
  expect(providerFetch).toHaveBeenCalledTimes(3);
  await run(at(360));
  expect(providerFetch).toHaveBeenCalledTimes(4);
  expect(String(providerFetch.mock.calls[2]?.[0])).toMatch(/wakatime/);
  expect(String(providerFetch.mock.calls[3]?.[0])).toMatch(/github/);
});

it("does not let two background workers run the same connection", async () => {
  const { createProductivityJob } =
    await import("../src/sprint2/productivityJob.js");
  await saveConnection(db, box, ids[0], "github", "one", "github-test");
  providerFetch.mockResolvedValue(Response.json([]));
  await Promise.all([
    createProductivityJob(db, box, providerFetch)(now),
    createProductivityJob(db, box, providerFetch)(now),
  ]);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

it("snapshots global and league ranks at 23:59 UTC and starts the next week at zero", async () => {
  const { lockClosedWeeks } = await import("../src/sprint2/weeklyLock.js");
  const week = "2026-11-23";
  await db.query(
    "UPDATE leetcode_accounts SET linked_at='2026-11-24T12:00:00Z'",
  );
  const group = await data(
    await call("/groups", "POST", { name: "Weekly league" }),
  );
  await call("/groups/join", "POST", { code: group.joinCode }, 1);
  await db.query(
    "UPDATE group_memberships SET joined_at='2026-11-24T12:00:00Z'",
  );
  await db.query(
    `INSERT INTO weekly_scores(user_id,week_start,points,score_reached_at)
    VALUES($1,$3,5,'2026-11-24T12:00:00Z'),($2,$3,5,'2026-11-25T12:00:00Z')`,
    [ids[0], ids[1], week],
  );
  const snapshot = async () =>
    (
      await db.query(
        "SELECT standings FROM weekly_leaderboard_snapshots WHERE week_start=$1",
        [week],
      )
    ).rows[0]?.standings;

  await lockClosedWeeks(db, new Date("2026-11-29T23:58:59Z"));
  expect(await snapshot()).toBeUndefined();
  now = new Date("2026-11-29T23:59:00Z");
  await Promise.all([lockClosedWeeks(db, now), lockClosedWeeks(db, now)]);
  const standings = await snapshot();
  expect(standings).toEqual(
    expect.arrayContaining([
      { board: "global", userId: ids[0], username: "one", rank: 1, points: 5 },
      { board: "global", userId: ids[1], username: "two", rank: 2, points: 5 },
      { board: group.id, userId: ids[1], username: "two", rank: 2, points: 5 },
    ]),
  );
  now = new Date("2026-11-30T00:00:00Z");
  const leaderboard = await data<{ top: { points: number }[] }>(
    await call("/leaderboard"),
  );
  expect(leaderboard.top.map((row) => row.points)).toEqual([0, 0, 0]);
  expect(await snapshot()).toEqual(standings);
});

it("serves past weekly boards: global, friends re-ranked, and leagues you were in", async () => {
  await db.query("DELETE FROM weekly_leaderboard_snapshots");
  const group = await data(
    await call("/groups", "POST", { name: "Old league" }),
  );
  await call("/groups/join", "POST", { code: group.joinCode }, 1);
  expect((await call("/friends", "POST", { username: "three" })).ok).toBe(true);
  const s = (who: number, board: string, rank: number, points: number) => ({
    board,
    userId: ids[who],
    username: ["one", "two", "three"][who],
    rank,
    points,
  });
  await db.query(
    `INSERT INTO weekly_leaderboard_snapshots(week_start,locked_at,standings) VALUES
    ('2026-11-16','2026-11-22T23:59:00Z','[]'),('2026-11-23','2026-11-29T23:59:00Z',$1)`,
    [
      JSON.stringify([
        s(1, "global", 1, 9),
        s(0, "global", 2, 5),
        s(2, "global", 2, 5),
        s(1, group.id, 1, 9),
        s(0, group.id, 2, 5),
      ]),
    ],
  );

  const weeks = await data<{ weeks: { weekStart: string }[] }>(
    await call("/leaderboard/weeks"),
  );
  expect(weeks.weeks.map((w) => w.weekStart)).toEqual([
    "2026-11-23",
    "2026-11-16",
  ]);

  type Week = {
    entries: { userId: string; rank: number; badge: { pattern: string } }[];
    you: { rank: number } | null;
    leagues: { id: string; name: string }[];
  };
  const global = await data<Week>(await call("/leaderboard/weeks/2026-11-23"));
  expect(global.entries.map((e) => e.rank)).toEqual([1, 2, 2]);
  expect(global.you?.rank).toBe(2);
  expect(global.entries[0]?.badge.pattern).toBe("solid");
  expect(global.leagues).toEqual([{ id: group.id, name: "Old league" }]);

  // One follows three: two drops out and the tied pair shares first.
  const friends = await data<Week>(
    await call("/leaderboard/weeks/2026-11-23?scope=friends"),
  );
  expect(friends.entries.map((e) => [e.userId, e.rank])).toEqual([
    [ids[0], 1],
    [ids[2], 1],
  ]);

  // Leaving later doesn't hide a week you were ranked in.
  await call(`/groups/${group.id}/leave`, "POST", undefined, 1);
  const league = await data<Week>(
    await call(
      `/leaderboard/weeks/2026-11-23?scope=group&group=${group.id}`,
      "GET",
      undefined,
      1,
    ),
  );
  expect(league.entries.map((e) => e.userId)).toEqual([ids[1], ids[0]]);

  // Never in it: no league listed, and asking for it directly is a 404.
  const outsider = await data<Week>(
    await call("/leaderboard/weeks/2026-11-23", "GET", undefined, 2),
  );
  expect(outsider.leagues).toEqual([]);
  expect(
    (
      await call(
        `/leaderboard/weeks/2026-11-23?scope=group&group=${group.id}`,
        "GET",
        undefined,
        2,
      )
    ).status,
  ).toBe(404);

  expect((await call("/leaderboard/weeks/2026-11-30")).status).toBe(404);
  expect((await call("/leaderboard/weeks/last-week")).status).toBe(404);
  expect((await call("/leaderboard/weeks/2026-11-23?scope=month")).status).toBe(
    400,
  );
});

it("marks revoked/expired connections stale, preserves totals, and ignores provider outages", async () => {
  await saveConnection(db, box, ids[0], "github", "one", "provider-token");
  await transaction(db, (c) =>
    saveProductivityTotals(c, ids[0], "github", [
      { date: "2026-11-28", total: 5 },
    ]),
  );
  await transaction(db, (c) =>
    saveProductivityTotals(c, ids[0], "github", [
      { date: "2026-11-28", total: 5 },
    ]),
  );
  providerFetch.mockResolvedValue(new Response("{}", { status: 503 }));
  expect((await call("/connections/github/check", "POST")).status).toBe(503);
  expect((await data(await call("/connections"))).connections[0]!.status).toBe(
    "connected",
  );
  providerFetch.mockResolvedValue(new Response("{}", { status: 401 }));
  expect((await call("/connections/github/check", "POST")).status).toBe(409);
  expect((await data(await call("/connections"))).connections[0]!.status).toBe(
    "stale",
  );
  expect(
    (
      await db.query(
        "SELECT github_commits FROM daily_totals WHERE user_id=$1",
        [ids[0]],
      )
    ).rows[0].github_commits,
  ).toBe(5);
  await saveConnection(
    db,
    box,
    ids[0],
    "github",
    "one",
    "new-token",
    new Date(now.getTime() - 1),
  );
  expect((await data(await call("/connections"))).connections[0]!.status).toBe(
    "stale",
  );
  await call("/connections/github", "DELETE");
  expect(
    (await db.query("SELECT token_ciphertext FROM service_connections")).rows[0]
      .token_ciphertext,
  ).toBeNull();
  expect(
    (await db.query("SELECT github_commits FROM daily_totals")).rows[0]
      .github_commits,
  ).toBe(5);
});
