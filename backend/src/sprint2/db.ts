import type { Pool, PoolClient } from "pg";
import { ApiError } from "../leetcode.js";
export type Database = Pick<Pool, "query" | "connect">;
export type Queryable = Pick<Pool, "query">;
export async function transaction<T>(
  db: Database,
  run: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL lock_timeout='5s'");
    const result = await run(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export function uuid(id: unknown): asserts id is string {
  if (
    typeof id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    throw new ApiError(404, "not_found", "Not found.");
}
export async function postGate(
  db: Queryable,
  user: string,
  slug: string,
  id: string,
) {
  uuid(id);
  const p = (
    await db.query(
      `SELECT p.id,p.user_id AS author,EXISTS(SELECT 1 FROM discussion_unlocks u WHERE u.user_id=$3 AND u.problem_id=p.problem_id) AS unlocked
    FROM posts p JOIN problems pr ON pr.id=p.problem_id WHERE p.id=$1 AND pr.slug=$2`,
      [id, slug, user],
    )
  ).rows[0];
  if (!p) throw new ApiError(404, "not_found", "Post not found.");
  if (!p.unlocked)
    throw new ApiError(
      403,
      "locked",
      "Solve this problem before accessing posts.",
    );
  return p;
}
