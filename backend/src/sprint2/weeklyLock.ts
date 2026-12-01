import { weekStart } from "../leetcode.js";
import { transaction, type Database, type Queryable } from "./db.js";

const weekMs = 7 * 86_400_000;

export function weekLockTime(start: Date) {
  return new Date(start.getTime() + weekMs - 60_000);
}

export async function lockScoreWeek(db: Queryable, week: string) {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext('stacksprint_weekly_scores'),hashtext($1))",
    [week],
  );
}

export async function lockClosedWeeks(db: Database, now = new Date()) {
  const start = weekStart(now);
  const latest =
    now >= weekLockTime(start) ? start : new Date(start.getTime() - weekMs);
  const weeks = await db.query<{ week: string }>(
    `SELECT to_char(weeks.week_start,'YYYY-MM-DD') AS week
    FROM (SELECT week_start FROM weekly_scores WHERE week_start<=$1::date UNION SELECT $1::date) AS weeks
    WHERE NOT EXISTS(SELECT 1 FROM weekly_leaderboard_snapshots a WHERE a.week_start=weeks.week_start)
    ORDER BY weeks.week_start`,
    [latest.toISOString().slice(0, 10)],
  );
  for (const { week } of weeks.rows) {
    const cutoff = weekLockTime(new Date(`${week}T00:00:00Z`));
    await transaction(db, async (c) => {
      await lockScoreWeek(c, week);
      const standings = await c.query(
        `WITH entrants AS (
          SELECT 'global' AS board,user_id,username FROM leetcode_accounts WHERE linked_at<=$2
          UNION
          SELECT m.group_id::text,m.user_id,COALESCE(a.username,'Member')
          FROM group_memberships m LEFT JOIN leetcode_accounts a ON a.user_id=m.user_id AND a.linked_at<=$2
          WHERE m.joined_at<=$2 AND (m.left_at IS NULL OR m.left_at>$2)
        )
        SELECT board,e.user_id AS "userId",username,COALESCE(s.points,0) AS points,
        rank() OVER(PARTITION BY board ORDER BY COALESCE(s.points,0) DESC,s.score_reached_at ASC NULLS LAST)::integer AS rank
        FROM entrants e LEFT JOIN weekly_scores s ON s.user_id=e.user_id AND s.week_start=$1
        ORDER BY board,rank,username,e.user_id`,
        [week, cutoff],
      );
      await c.query(
        "INSERT INTO weekly_leaderboard_snapshots(week_start,locked_at,standings) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [week, cutoff, JSON.stringify(standings.rows)],
      );
    });
  }
}
