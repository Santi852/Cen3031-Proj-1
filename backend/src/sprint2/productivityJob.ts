import { ApiError } from "../leetcode.js";
import { syncProductivity } from "./connections.js";
import type { Database } from "./db.js";
import { createGithubCollector } from "./githubCollector.js";
import type { SecretBox } from "./secrets.js";
import { createWakaTimeCollector } from "./wakaTimeCollector.js";

const minute = 60_000;
const sixHours = 360 * minute;

export function createProductivityJob(
  db: Database,
  box: SecretBox,
  request: typeof fetch = fetch,
) {
  const collect = {
    github: createGithubCollector(request),
    wakatime: createWakaTimeCollector(request),
  };
  return async function run(now = new Date()) {
    for (let count = 0; count < 10; count++) {
      const lease = new Date(Date.now() + 5 * minute);
      const job = (
        await db.query<{
          user_id: string;
          provider: "github" | "wakatime";
          token_ciphertext: string;
          sync_failures: number;
        }>(
          `WITH due AS (
            SELECT user_id,provider FROM service_connections
            WHERE status='connected' AND token_ciphertext IS NOT NULL AND next_sync_at<=$1
            ORDER BY next_sync_at,user_id,provider LIMIT 1 FOR UPDATE SKIP LOCKED
          )
          UPDATE service_connections AS c SET next_sync_at=$2 FROM due
          WHERE c.user_id=due.user_id AND c.provider=due.provider
          RETURNING c.user_id,c.provider,c.token_ciphertext,c.sync_failures`,
          [now, lease],
        )
      ).rows[0];
      if (!job) return;

      let delay = sixHours;
      let failures = 0;
      try {
        await syncProductivity(
          db,
          box,
          job.user_id,
          job.provider,
          now,
          collect[job.provider],
          job.token_ciphertext,
        );
      } catch (error) {
        failures = Math.min(job.sync_failures + 1, 10);
        delay = Math.min(sixHours, 2 ** (failures - 1) * minute);
        if (error instanceof ApiError)
          delay = Math.max(
            delay,
            Math.min(1440, error.minutesRemaining) * minute,
          );
      }
      await db.query(
        `UPDATE service_connections SET next_sync_at=$5,sync_failures=$6
          WHERE user_id=$1 AND provider=$2 AND token_ciphertext=$3 AND next_sync_at=$4 AND status='connected'`,
        [
          job.user_id,
          job.provider,
          job.token_ciphertext,
          lease,
          new Date(now.getTime() + delay),
          failures,
        ],
      );
    }
  };
}
