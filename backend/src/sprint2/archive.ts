// Past weekly leaderboards (2-16). The Sunday 23:59 UTC lock job (2-15,
// weeklyLock.ts) saves each week's final standings; this reads them back.
// Snapshots never change, so a past week always shows what people saw then.
import { ApiError } from "../leetcode.js";
import type { Queryable } from "./db.js";
import { uuid } from "./db.js";
import { DEFAULT_BADGE } from "./domain.js";

export type Standing = {
  board: string; // "global" or a group id
  userId: string;
  username: string;
  points: number;
  rank: number;
};

export type ArchiveScope = "global" | "friends" | "group";

// Friends isn't saved by the lock job (who you follow changes), so it's the
// global board kept to you + the people you follow now, ranked again among
// themselves. Tied players keep sharing a rank: the snapshot's rank already
// includes the earliest-score tie-break, so a new rank is 1 + how many kept
// players had a strictly better old rank.
export function rerank(rows: Standing[], keep: Set<string>): Standing[] {
  const kept = rows
    .filter((r) => keep.has(r.userId))
    .sort((a, b) => a.rank - b.rank);
  return kept.map((r) => ({
    ...r,
    rank: 1 + kept.filter((o) => o.rank < r.rank).length,
  }));
}

const WEEK = /^\d{4}-\d{2}-\d{2}$/;

export async function archivedWeeks(db: Queryable) {
  const rows = (
    await db.query(
      `SELECT to_char(week_start,'YYYY-MM-DD') AS "weekStart",locked_at AS "lockedAt"
      FROM weekly_leaderboard_snapshots ORDER BY week_start DESC`,
    )
  ).rows;
  return { weeks: rows };
}

export async function archivedBoard(
  db: Queryable,
  user: string,
  week: string,
  scope: unknown = "global",
  groupId?: unknown,
) {
  if (
    typeof scope !== "string" ||
    !["global", "friends", "group"].includes(scope)
  )
    throw new ApiError(
      400,
      "invalid",
      "Scope must be global, friends or group.",
    );
  if (!WEEK.test(week))
    throw new ApiError(404, "not_found", "No leaderboard was saved that week.");
  const snapshot = (
    await db.query(
      `SELECT to_char(week_start,'YYYY-MM-DD') AS "weekStart",locked_at AS "lockedAt",standings
      FROM weekly_leaderboard_snapshots WHERE week_start=$1::date`,
      [week],
    )
  ).rows[0];
  if (!snapshot)
    throw new ApiError(404, "not_found", "No leaderboard was saved that week.");
  const standings: Standing[] = snapshot.standings;

  // Leagues you can open for this week: ones you were ranked in when the
  // week locked, plus ones you're in now (a newer member can look back).
  // Archived (empty) leagues still show if you were in them that week.
  const boardIds = [
    ...new Set(standings.map((s) => s.board).filter((b) => b !== "global")),
  ];
  const leagues = boardIds.length
    ? (
        await db.query(
          `SELECT g.id,g.name FROM groups g WHERE g.id=ANY($1::uuid[]) AND (
            g.id::text=ANY($3::text[])
            OR (g.archived_at IS NULL AND EXISTS(SELECT 1 FROM group_memberships m
              WHERE m.group_id=g.id AND m.user_id=$2 AND m.left_at IS NULL)))
          ORDER BY g.name,g.id`,
          [
            boardIds,
            user,
            standings
              .filter((s) => s.board !== "global" && s.userId === user)
              .map((s) => s.board),
          ],
        )
      ).rows
    : [];

  let rows: Standing[];
  if (scope === "group") {
    uuid(groupId);
    if (!leagues.some((l: { id: string }) => l.id === groupId))
      throw new ApiError(
        404,
        "not_found",
        "That league doesn't exist or you weren't in it.",
      );
    rows = standings.filter((s) => s.board === groupId);
  } else if (scope === "friends") {
    const follows = (
      await db.query("SELECT followed_id FROM follows WHERE user_id=$1", [user])
    ).rows.map((r: { followed_id: string }) => r.followed_id);
    rows = rerank(
      standings.filter((s) => s.board === "global"),
      new Set([user, ...follows]),
    );
  } else {
    rows = standings.filter((s) => s.board === "global");
  }

  // Badges are today's, not the week's: the lock job doesn't save them, and
  // a badge is who you are rather than a score.
  const ids = rows.map((r) => r.userId);
  const badges = new Map<string, unknown>(
    ids.length
      ? (
          await db.query(
            `SELECT user_id,pattern,primary_color,secondary_color FROM profile_badges WHERE user_id=ANY($1::uuid[])`,
            [ids],
          )
        ).rows.map(
          (b: {
            user_id: string;
            pattern: string;
            primary_color: string;
            secondary_color: string;
          }) => [
            b.user_id,
            {
              pattern: b.pattern,
              primary: b.primary_color,
              secondary: b.secondary_color,
            },
          ],
        )
      : [],
  );
  const entries = rows.map(({ userId, username, points, rank }) => ({
    rank,
    userId,
    username,
    points,
    badge: badges.get(userId) ?? DEFAULT_BADGE,
  }));
  return {
    weekStart: snapshot.weekStart,
    lockedAt: snapshot.lockedAt,
    scope,
    leagues,
    entries,
    you: entries.find((e) => e.userId === user) ?? null,
  };
}
