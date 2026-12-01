import express from "express";
import { randomInt } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../auth/middleware.js";
import { createUserStore } from "../auth/users.js";
import { createTokenService } from "../auth/tokens.js";
import { ApiError, weekStart } from "../leetcode.js";
import type { SprintOptions } from "../sprint1.js";
import { archivedBoard, archivedWeeks } from "./archive.js";
import { transaction, uuid, type Queryable } from "./db.js";
import {
  activity,
  dateKey,
  parseBadge,
  parseGoal,
  timeZone,
  DEFAULT_BADGE,
} from "./domain.js";

const badgeSql = `json_build_object('pattern',COALESCE(b.pattern,'solid'),'primary',COALESCE(b.primary_color,'purple'),'secondary',COALESCE(b.secondary_color,'white'))`;
export async function board(
  db: Queryable,
  user: string,
  now: Date,
  scope = "global",
  groupId?: string,
) {
  if (!["global", "friends", "group"].includes(scope))
    throw new ApiError(400, "invalid", "Unknown leaderboard scope.");
  const rows = (
    await db.query(
      `SELECT u.id AS "userId",COALESCE(a.username,'Member') AS username,COALESCE(s.points,0) AS points,
    ${badgeSql} AS badge,rank() OVER(ORDER BY COALESCE(s.points,0) DESC,s.score_reached_at ASC NULLS LAST)::integer AS rank
    FROM users u LEFT JOIN leetcode_accounts a ON a.user_id=u.id
    LEFT JOIN weekly_scores s ON s.user_id=u.id AND s.week_start=$1
    LEFT JOIN profile_badges b ON b.user_id=u.id
    WHERE (($3='global' AND a.user_id IS NOT NULL)
      OR ($3='friends' AND (u.id=$2 OR EXISTS(SELECT 1 FROM follows f WHERE f.user_id=$2 AND f.followed_id=u.id)))
      OR ($3='group' AND EXISTS(SELECT 1 FROM group_memberships m WHERE m.group_id=$4 AND m.user_id=u.id AND m.left_at IS NULL)))
    ORDER BY rank,username,u.id`,
      [weekStart(now).toISOString().slice(0, 10), user, scope, groupId ?? null],
    )
  ).rows;
  return {
    period: "week",
    top: rows.slice(0, 4),
    you: rows.find((x) => x.userId === user) ?? null,
    members: rows,
  };
}
export async function getActivity(
  db: Queryable,
  user: string,
  now: Date,
  tz?: string,
  source = "leetcode",
) {
  const info = (
    await db.query(
      `SELECT u.timezone,a.last_synced_at,a.user_id AS linked FROM users u LEFT JOIN leetcode_accounts a ON a.user_id=u.id WHERE u.id=$1`,
      [user],
    )
  ).rows[0];
  if (!info?.linked)
    throw new ApiError(409, "unlinked", "Link your LeetCode account first.");
  const zone = timeZone(tz ?? info.timezone);
  const rows = (
    await db.query(
      `SELECT to_char(first_solved_at AT TIME ZONE $2,'YYYY-MM-DD') AS day,count(*)::integer AS count
    FROM submissions WHERE user_id=$1 AND source=$4 AND first_solved_at <= $3 GROUP BY 1 ORDER BY 1`,
      [user, zone, now, source],
    )
  ).rows;
  const counts = new Map<string, number>(rows.map((r) => [r.day, r.count]));
  const tracked =
    rows[0]?.day ??
    (info.last_synced_at ? dateKey(info.last_synced_at, zone) : null);
  return { ...activity(counts, dateKey(now, zone), tracked), timeZone: zone };
}
export async function dashboardCounts(
  db: Queryable,
  user: string,
  start: Date,
  now: Date,
  source = "leetcode",
) {
  // daily_totals only tracks live LeetCode solves. Demo mode runs on its own
  // small database, so it counts its solves directly.
  if (source !== "leetcode") {
    const counts = { easy: 0, medium: 0, hard: 0 };
    const rows = await db.query(
      `SELECT p.difficulty,count(*)::integer AS count FROM submissions s JOIN problems p ON p.id=s.problem_id
      WHERE user_id=$1 AND source=$4 AND first_solved_at >= $2 AND first_solved_at <= $3 GROUP BY p.difficulty`,
      [user, start, now, source],
    );
    for (const row of rows.rows)
      counts[row.difficulty as keyof typeof counts] = row.count;
    return counts;
  }
  // Completed UTC days use the indexed aggregate. Only partial boundary days
  // read solves, preserving Sprint 1's rolling 30-day timestamp semantics.
  const rows = (
    await db.query(
      `WITH bounds AS (
    SELECT $2::timestamptz AS start_at,$3::timestamptz AS end_at,
      ($2::timestamptz AT TIME ZONE 'UTC')::date AS first_day,($3::timestamptz AT TIME ZONE 'UTC')::date AS last_day),
  counts AS (
    SELECT d.easy,d.medium,d.hard FROM daily_totals d,bounds b WHERE d.user_id=$1 AND d.day>=b.first_day AND d.day<b.last_day
      AND (d.day>b.first_day OR b.start_at=(b.first_day::timestamp AT TIME ZONE 'UTC'))
    UNION ALL
    SELECT (p.difficulty='easy')::int,(p.difficulty='medium')::int,(p.difficulty='hard')::int
      FROM submissions s JOIN problems p ON p.id=s.problem_id CROSS JOIN bounds b
      WHERE s.user_id=$1 AND s.source='leetcode' AND s.first_solved_at>=b.start_at AND s.first_solved_at<=b.end_at
        AND ((s.first_solved_at AT TIME ZONE 'UTC')::date=b.last_day
          OR ((s.first_solved_at AT TIME ZONE 'UTC')::date=b.first_day AND b.start_at<>(b.first_day::timestamp AT TIME ZONE 'UTC'))))
  SELECT COALESCE(sum(easy),0)::int AS easy,COALESCE(sum(medium),0)::int AS medium,COALESCE(sum(hard),0)::int AS hard FROM counts`,
      [user, start, now],
    )
  ).rows;
  return rows[0];
}
function code() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 10 }, () => chars[randomInt(chars.length)]).join(
    "",
  );
}
async function member(db: Queryable, id: string, user: string, lock = false) {
  uuid(id);
  const g = (
    await db.query(
      `SELECT g.* FROM groups g WHERE g.id=$1 AND g.archived_at IS NULL AND EXISTS(
    SELECT 1 FROM group_memberships m WHERE m.group_id=g.id AND m.user_id=$2 AND m.left_at IS NULL) ${lock ? "FOR UPDATE" : ""}`,
      [id, user],
    )
  ).rows[0];
  if (!g)
    throw new ApiError(
      404,
      "not_found",
      "That league doesn't exist or you're not in it.",
    );
  return g;
}
async function league(db: Queryable, id: string, user: string, now: Date) {
  const g = await member(db, id, user);
  return {
    id: g.id,
    name: g.name,
    joinCode: g.join_code,
    isCreator: g.creator_id === user,
    members: (await board(db, user, now, "group", id)).members,
  };
}
export function createSocialRouter(options: SprintOptions) {
  const r = express.Router();
  const db = options.database;
  const now = options.now ?? (() => new Date());
  const source = options.leetcodeMode === "demo" ? "demo" : "leetcode";
  r.use((req, _res, next) => {
    if (
      !/^\/(me|groups|friends|dashboard\/activity|dashboard\/productivity|leaderboard\/weeks)(\/|$)/.test(
        req.path,
      )
    )
      next("router");
    else next();
  });
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  r.use(
    requireAuth(createUserStore(db), createTokenService(options.jwtSecret)),
    express.json({ limit: "16kb" }),
  );
  r.use(
    rateLimit({
      windowMs: 60000,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  r.get("/me/goal", async (_req, res) => {
    const goal = (
      await db.query(
        "SELECT total,easy,medium,hard FROM weekly_goals WHERE user_id=$1",
        [res.locals.user.id],
      )
    ).rows[0];
    if (!goal) res.status(204).end();
    else res.json(goal);
  });
  r.put("/me/goal", async (req, res) => {
    const g = parseGoal(req.body);
    await db.query(
      `INSERT INTO weekly_goals(user_id,total,easy,medium,hard) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(user_id) DO UPDATE SET total=EXCLUDED.total,easy=EXCLUDED.easy,medium=EXCLUDED.medium,hard=EXCLUDED.hard`,
      [res.locals.user.id, g.total, g.easy, g.medium, g.hard],
    );
    res.json(g);
  });
  r.delete("/me/goal", async (_req, res) => {
    await db.query("DELETE FROM weekly_goals WHERE user_id=$1", [
      res.locals.user.id,
    ]);
    res.status(204).end();
  });
  r.get("/me/badge", async (_req, res) => {
    res.json(
      (
        await db.query(
          "SELECT pattern,primary_color AS primary,secondary_color AS secondary FROM profile_badges WHERE user_id=$1",
          [res.locals.user.id],
        )
      ).rows[0] ?? DEFAULT_BADGE,
    );
  });
  r.put("/me/badge", async (req, res) => {
    const b = parseBadge(req.body);
    await db.query(
      `INSERT INTO profile_badges(user_id,pattern,primary_color,secondary_color) VALUES($1,$2,$3,$4)
    ON CONFLICT(user_id) DO UPDATE SET pattern=EXCLUDED.pattern,primary_color=EXCLUDED.primary_color,secondary_color=EXCLUDED.secondary_color`,
      [res.locals.user.id, b.pattern, b.primary, b.secondary],
    );
    res.json(b);
  });
  r.get("/me/timezone", async (_req, res) =>
    res.json(
      (
        await db.query("SELECT timezone FROM users WHERE id=$1", [
          res.locals.user.id,
        ])
      ).rows[0],
    ),
  );
  r.put("/me/timezone", async (req, res) => {
    const tz = timeZone(req.body?.timezone);
    await db.query("UPDATE users SET timezone=$2 WHERE id=$1", [
      res.locals.user.id,
      tz,
    ]);
    res.json({ timezone: tz });
  });
  r.get("/dashboard/activity", async (req, res) =>
    res.json(
      await getActivity(
        db,
        res.locals.user.id,
        now(),
        req.query.tz === undefined ? undefined : timeZone(req.query.tz),
        source,
      ),
    ),
  );
  // Past weeks (2-16): the list of locked weeks, then one week's board.
  r.get("/leaderboard/weeks", async (_req, res) => {
    res.json(await archivedWeeks(db));
  });
  r.get("/leaderboard/weeks/:week", async (req, res) => {
    res.json(
      await archivedBoard(
        db,
        res.locals.user.id,
        req.params.week,
        req.query.scope,
        req.query.group,
      ),
    );
  });
  r.get("/dashboard/productivity", async (req, res) => {
    if (
      req.query.range !== undefined &&
      !["week", "30d"].includes(String(req.query.range))
    )
      throw new ApiError(400, "invalid", "Range must be week or 30d.");
    const end = now();
    const start =
      req.query.range === "30d"
        ? new Date(end.getTime() - 29 * 86400000)
        : weekStart(end);
    const days = (
      await db.query(
        `SELECT to_char(day,'YYYY-MM-DD') AS date,github_commits AS "githubCommits",
        ide_seconds AS "ideSeconds",ide_languages AS "ideLanguages" FROM daily_totals
        WHERE user_id=$1 AND day BETWEEN $2 AND $3 ORDER BY day`,
        [
          res.locals.user.id,
          start.toISOString().slice(0, 10),
          end.toISOString().slice(0, 10),
        ],
      )
    ).rows;
    res.json({
      days,
      githubCommits: days.reduce((n, d) => n + d.githubCommits, 0),
      ideSeconds: days.reduce((n, d) => n + d.ideSeconds, 0),
    });
  });
  r.get("/groups", async (_req, res) => {
    const user = res.locals.user.id;
    const ids = (
      await db.query(
        `SELECT g.id FROM groups g JOIN group_memberships m ON m.group_id=g.id WHERE m.user_id=$1 AND m.left_at IS NULL AND g.archived_at IS NULL ORDER BY g.created_at,g.id`,
        [user],
      )
    ).rows;
    const result = [];
    for (const row of ids) {
      const g = await league(db, row.id, user, now());
      result.push({
        id: g.id,
        name: g.name,
        isCreator: g.isCreator,
        memberCount: g.members.length,
        yourRank: g.members.find((m) => m.userId === user)?.rank ?? null,
      });
    }
    res.json(result);
  });
  r.post("/groups", async (req, res) => {
    const name = req.body?.name;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 40)
      throw new ApiError(
        400,
        "invalid",
        "Give your league a name of 1 to 40 characters.",
      );
    const user = res.locals.user.id;
    const id = await transaction(db, async (c) => {
      let id: string | undefined;
      for (let i = 0; i < 5 && !id; i++)
        id = (
          await c.query(
            `INSERT INTO groups(name,creator_id,join_code) VALUES($1,$2,$3) ON CONFLICT(join_code) DO NOTHING RETURNING id`,
            [name.trim(), user, code()],
          )
        ).rows[0]?.id;
      if (!id)
        throw new ApiError(
          503,
          "unavailable",
          "Could not create a unique join code. Try again.",
        );
      await c.query(
        "INSERT INTO group_memberships(group_id,user_id) VALUES($1,$2)",
        [id, user],
      );
      return id;
    });
    res.status(201).json(await league(db, id, user, now()));
  });
  r.post("/groups/join", async (req, res) => {
    const raw = req.body?.code;
    if (typeof raw !== "string" || raw.length > 50)
      throw new ApiError(400, "invalid", "Enter a join code.");
    const user = res.locals.user.id;
    const id = await transaction(db, async (c) => {
      const g = (
        await c.query(
          "SELECT id FROM groups WHERE join_code=$1 AND archived_at IS NULL FOR UPDATE",
          [raw.replace(/\s/g, "").toUpperCase()],
        )
      ).rows[0];
      if (!g) throw new ApiError(404, "not_found", "No league has that code.");
      const inserted = await c.query(
        `INSERT INTO group_memberships(group_id,user_id) VALUES($1,$2) ON CONFLICT(group_id,user_id) WHERE left_at IS NULL DO NOTHING RETURNING id`,
        [g.id, user],
      );
      if (!inserted.rowCount)
        throw new ApiError(
          409,
          "already_member",
          "You're already in this league.",
        );
      return g.id;
    });
    res.json(await league(db, id, user, now()));
  });
  r.get("/groups/:id", async (req, res) =>
    res.json(await league(db, req.params.id, res.locals.user.id, now())),
  );
  r.get("/groups/:id/leaderboard", async (req, res) => {
    await member(db, req.params.id, res.locals.user.id);
    res.json(
      await board(db, res.locals.user.id, now(), "group", req.params.id),
    );
  });
  r.post("/groups/:id/leave", async (req, res) => {
    await transaction(db, async (c) => {
      const user = res.locals.user.id;
      const g = await member(c, req.params.id, user, true);
      await c.query(
        "UPDATE group_memberships SET left_at=now() WHERE group_id=$1 AND user_id=$2 AND left_at IS NULL",
        [g.id, user],
      );
      const next = (
        await c.query(
          "SELECT user_id FROM group_memberships WHERE group_id=$1 AND left_at IS NULL ORDER BY joined_at,id LIMIT 1",
          [g.id],
        )
      ).rows[0];
      if (!next)
        await c.query("UPDATE groups SET archived_at=now() WHERE id=$1", [
          g.id,
        ]);
      else if (g.creator_id === user)
        await c.query("UPDATE groups SET creator_id=$2 WHERE id=$1", [
          g.id,
          next.user_id,
        ]);
    });
    res.status(204).end();
  });
  r.post("/groups/:id/code", async (req, res) => {
    const joinCode = await transaction(db, async (c) => {
      const g = await member(c, req.params.id, res.locals.user.id, true);
      if (g.creator_id !== res.locals.user.id)
        throw new ApiError(
          403,
          "forbidden",
          "Only the creator can regenerate the code.",
        );
      for (let i = 0; i < 5; i++) {
        const next = code();
        if (next === g.join_code) continue;
        // The unique constraint is the final collision guard; a collision returns a retryable error.
        const conflict = (
          await c.query("SELECT 1 FROM groups WHERE join_code=$1", [next])
        ).rowCount;
        if (conflict) continue;
        await c.query("UPDATE groups SET join_code=$2 WHERE id=$1", [
          g.id,
          next,
        ]);
        return next;
      }
      throw new ApiError(
        503,
        "unavailable",
        "Could not rotate the code. Try again.",
      );
    });
    res.json({ joinCode });
  });
  async function friends(user: string, followers = false) {
    const rows = (
      await db.query(
        `SELECT u.id AS "userId",a.username,${badgeSql} AS badge,COALESCE(s.points,0) AS "weeklyPoints"
      FROM follows f JOIN users u ON u.id=${followers ? "f.user_id" : "f.followed_id"} JOIN leetcode_accounts a ON a.user_id=u.id
      LEFT JOIN weekly_scores s ON s.user_id=u.id AND s.week_start=$2 LEFT JOIN profile_badges b ON b.user_id=u.id
      WHERE ${followers ? "f.followed_id" : "f.user_id"}=$1 ORDER BY lower(a.username),u.id`,
        [user, weekStart(now()).toISOString().slice(0, 10)],
      )
    ).rows;
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        dayStreak: (await getActivity(db, row.userId, now(), undefined, source))
          .dailyStreak,
      })),
    );
  }
  r.get("/friends", async (_req, res) =>
    res.json(await friends(res.locals.user.id)),
  );
  r.get("/friends/followers", async (_req, res) =>
    res.json(await friends(res.locals.user.id, true)),
  );
  r.post("/friends", async (req, res) => {
    const name = req.body?.username;
    if (typeof name !== "string" || !name.trim() || name.length > 50)
      throw new ApiError(400, "invalid", "Enter a LeetCode username.");
    const target = (
      await db.query(
        "SELECT user_id FROM leetcode_accounts WHERE lower(username)=lower($1)",
        [name.trim()],
      )
    ).rows[0];
    if (!target)
      throw new ApiError(
        404,
        "not_found",
        "No StackSprint player has that LeetCode username.",
      );
    if (target.user_id === res.locals.user.id)
      throw new ApiError(400, "self", "You can't follow yourself.");
    const inserted = await db.query(
      "INSERT INTO follows(user_id,followed_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING user_id",
      [res.locals.user.id, target.user_id],
    );
    if (!inserted.rowCount)
      throw new ApiError(
        409,
        "already_following",
        "You already follow this player.",
      );
    res
      .status(201)
      .json(
        (await friends(res.locals.user.id)).find(
          (f) => f.userId === target.user_id,
        ),
      );
  });
  r.delete("/friends/:id", async (req, res) => {
    uuid(req.params.id);
    await db.query("DELETE FROM follows WHERE user_id=$1 AND followed_id=$2", [
      res.locals.user.id,
      req.params.id,
    ]);
    res.status(204).end();
  });
  r.get("/friends/streaks", async (_req, res) => {
    const user = res.locals.user.id;
    const following = await friends(user);
    const own = (
      await db.query(
        "SELECT username FROM leetcode_accounts WHERE user_id=$1",
        [user],
      )
    ).rows[0];
    const streak = own
      ? (await getActivity(db, user, now(), undefined, source)).dailyStreak
      : 0;
    const rows = [
      { userId: user, username: own?.username ?? "you", streak },
      ...following.map((f) => ({
        userId: f.userId,
        username: f.username,
        streak: f.dayStreak,
      })),
    ].sort(
      (a, b) => b.streak - a.streak || a.username.localeCompare(b.username),
    );
    const ranked = rows.map((row) => ({
      ...row,
      rank: 1 + rows.filter((r) => r.streak > row.streak).length,
    }));
    res.json({
      top: ranked.slice(0, 4),
      you: ranked.find((r) => r.userId === user),
      followingCount: following.length,
    });
  });
  return r;
}
