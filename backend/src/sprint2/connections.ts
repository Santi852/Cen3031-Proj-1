import express from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { requireAuth } from "../auth/middleware.js";
import { createUserStore } from "../auth/users.js";
import { createTokenService } from "../auth/tokens.js";
import { ApiError } from "../leetcode.js";
import type { SprintOptions } from "../sprint1.js";
import { transaction, type Database, type Queryable } from "./db.js";
import { createGithubCollector } from "./githubCollector.js";
import type { ProductivityDay } from "./providerActivity.js";
import { createWakaTimeCollector } from "./wakaTimeCollector.js";
import { createSecretBox, type SecretBox } from "./secrets.js";
export type GithubConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};
export type ConnectionOptions = {
  connectionEncryptionKey?: string;
  github?: GithubConfig;
  providerFetch?: typeof fetch;
  frontendOrigin?: string;
};
const digest = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
export function readConnectionConfig(
  env: NodeJS.ProcessEnv = process.env,
): ConnectionOptions {
  const key = env.CONNECTION_ENCRYPTION_KEY;
  if (key) createSecretBox(key);
  const clientId = env.GITHUB_CLIENT_ID,
    clientSecret = env.GITHUB_CLIENT_SECRET,
    redirectUri = env.GITHUB_REDIRECT_URI;
  if (!clientId && !clientSecret && !redirectUri)
    return key ? { connectionEncryptionKey: key } : {};
  if (!key || !clientId || !clientSecret || !redirectUri)
    throw new Error(
      "Set CONNECTION_ENCRYPTION_KEY, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and GITHUB_REDIRECT_URI together.",
    );
  const url = new URL(redirectUri);
  if (
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname)
      )) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/api/connections/github/callback"
  )
    throw new Error(
      "GITHUB_REDIRECT_URI must use HTTPS (or HTTP localhost) and /api/connections/github/callback.",
    );
  return {
    connectionEncryptionKey: key,
    github: { clientId, clientSecret, redirectUri },
  };
}
export async function saveConnection(
  db: Queryable,
  box: SecretBox,
  user: string,
  provider: "github" | "wakatime",
  account: string,
  token: string,
  expires: Date | null = null,
) {
  await db.query(
    `INSERT INTO service_connections(user_id,provider,account_name,token_ciphertext,status,expires_at,last_checked_at)
    VALUES($1,$2,$3,$4,'connected',$5,now()) ON CONFLICT(user_id,provider) DO UPDATE SET account_name=EXCLUDED.account_name,
    token_ciphertext=EXCLUDED.token_ciphertext,status='connected',expires_at=EXCLUDED.expires_at,last_checked_at=now(),
    next_sync_at='-infinity',sync_failures=0,updated_at=now()`,
    [user, provider, account, box.seal(token, `${user}:${provider}`), expires],
  );
}
export async function markConnectionStale(
  db: Queryable,
  user: string,
  provider: string,
  ciphertext: string,
) {
  await db.query(
    "UPDATE service_connections SET status='stale',updated_at=now() WHERE user_id=$1 AND provider=$2 AND token_ciphertext=$3",
    [user, provider, ciphertext],
  );
}
// Connector integration point: replace complete daily totals, never increment
// retries. Run within the connector's transaction after validating its response.
export async function saveProductivityTotals(
  db: Queryable,
  user: string,
  provider: "github" | "wakatime",
  days: ProductivityDay[],
) {
  for (const day of days) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
      !Number.isFinite(Date.parse(day.date)) ||
      new Date(day.date).toISOString().slice(0, 10) !== day.date ||
      !Number.isSafeInteger(day.total) ||
      day.total < 0 ||
      day.total > 2147483647
    )
      throw new ApiError(503, "unavailable", "Invalid provider totals.");
  }
  for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    if (provider === "github")
      await db.query(
        "INSERT INTO daily_totals(user_id,day,github_commits) VALUES($1,$2,$3) ON CONFLICT(user_id,day) DO UPDATE SET github_commits=EXCLUDED.github_commits",
        [user, day.date, day.total],
      );
    else
      await db.query(
        `INSERT INTO daily_totals(user_id,day,ide_seconds,ide_languages) VALUES($1,$2,$3,$4)
        ON CONFLICT(user_id,day) DO UPDATE SET ide_seconds=EXCLUDED.ide_seconds,ide_languages=EXCLUDED.ide_languages`,
        [user, day.date, day.total, JSON.stringify(day.languages ?? [])],
      );
  }
}
export async function syncProductivity(
  db: Database,
  box: SecretBox,
  user: string,
  provider: "github" | "wakatime",
  now: Date,
  collect: (
    token: string,
    account: string,
    key: string,
    now: Date,
  ) => Promise<ProductivityDay[]>,
  expectedCiphertext?: string,
) {
  const row = (
    await db.query<{
      account_name: string;
      token_ciphertext: string | null;
      status: string;
      expires_at: Date | null;
    }>(
      "SELECT account_name,token_ciphertext,status,expires_at FROM service_connections WHERE user_id=$1 AND provider=$2",
      [user, provider],
    )
  ).rows[0];
  if (
    !row?.token_ciphertext ||
    row.status === "disconnected" ||
    (expectedCiphertext && row.token_ciphertext !== expectedCiphertext)
  )
    throw new ApiError(409, "unlinked", "Connect the service first.");
  const ciphertext = row.token_ciphertext;
  try {
    if (row.status === "stale" || (row.expires_at && row.expires_at <= now))
      throw new ApiError(
        409,
        "stale",
        "Reconnect to sync. Saved activity has been kept.",
      );
    const days = await collect(
      box.open(ciphertext, `${user}:${provider}`),
      row.account_name,
      `${user}:${ciphertext}`,
      now,
    );
    await transaction(db, async (c) => {
      const current = await c.query(
        "UPDATE service_connections SET last_checked_at=$4 WHERE user_id=$1 AND provider=$2 AND token_ciphertext=$3 AND status='connected'",
        [user, provider, ciphertext, now],
      );
      if (!current.rowCount)
        throw new ApiError(
          409,
          "unlinked",
          "The connection changed. Try again.",
        );
      await saveProductivityTotals(c, user, provider, days);
    });
  } catch (error) {
    if (error instanceof ApiError && error.kind === "stale")
      await markConnectionStale(db, user, provider, ciphertext);
    throw error;
  }
}
export function createConnectionsRouter(
  options: SprintOptions & ConnectionOptions,
) {
  const r = express.Router();
  const db = options.database;
  const now = options.now ?? (() => new Date());
  const fetcher = options.providerFetch ?? fetch;
  const collectGithub = createGithubCollector(fetcher);
  const collectWakaTime = createWakaTimeCollector(fetcher);
  const box = options.connectionEncryptionKey
    ? createSecretBox(options.connectionEncryptionKey)
    : null;
  const config = options.github;
  const cookieName = "stacksprint_github_oauth";
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config?.redirectUri.startsWith("https:") ?? false,
    path: "/api/connections/github/callback",
    maxAge: 600000,
  };
  r.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    next();
  });
  r.use(
    rateLimit({
      windowMs: 900000,
      limit: 50,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  async function request(url: string, init: RequestInit) {
    try {
      return await fetcher(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new ApiError(
        503,
        "unavailable",
        "GitHub is unavailable. Try again later.",
      );
    }
  }
  function configured() {
    if (!config || !box)
      throw new ApiError(
        503,
        "not_configured",
        "GitHub connection is not configured on this server.",
      );
    return { config, box };
  }
  async function githubUser(token: string) {
    const response = await request("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "StackSprint",
      },
    });
    if (response.status === 401)
      throw new ApiError(401, "stale", "Reconnect GitHub to continue syncing.");
    if (!response.ok)
      throw new ApiError(
        503,
        "unavailable",
        "GitHub is unavailable or rate limited. Saved data is unchanged.",
      );
    const body = (await response.json().catch(() => null)) as {
      login?: unknown;
      id?: unknown;
    } | null;
    if (
      !body ||
      typeof body.login !== "string" ||
      !Number.isSafeInteger(body.id)
    )
      throw new ApiError(
        503,
        "unavailable",
        "GitHub returned an invalid profile.",
      );
    return body.login as string;
  }
  r.get("/github/callback", async (req, res) => {
    const { config, box } = configured();
    const state = req.query.state;
    const cookie = req.headers.cookie
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookieName + "="))
      ?.slice(cookieName.length + 1);
    if (
      typeof state !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(state) ||
      !cookie ||
      cookie.length !== state.length ||
      !timingSafeEqual(Buffer.from(state), Buffer.from(cookie))
    )
      throw new ApiError(
        400,
        "invalid_state",
        "GitHub authorization expired or belongs to another browser. Try connecting again.",
      );
    res.clearCookie(cookieName, {
      httpOnly: true,
      sameSite: "lax",
      secure: cookieOptions.secure,
      path: cookieOptions.path,
    });
    // Consume before contacting GitHub: callbacks, including denied/failed ones,
    // cannot be replayed. No account is selected from callback input.
    const pending = (
      await db.query(
        "DELETE FROM oauth_states WHERE state_hash=$1 AND expires_at>$2 RETURNING user_id,verifier_ciphertext,generation",
        [digest(state), now()],
      )
    ).rows[0];
    if (!pending)
      throw new ApiError(
        400,
        "invalid_state",
        "GitHub authorization expired. Try connecting again.",
      );
    if (req.query.error)
      throw new ApiError(
        400,
        "denied",
        "GitHub authorization was not completed.",
      );
    if (
      typeof req.query.code !== "string" ||
      !req.query.code ||
      req.query.code.length > 1000
    )
      throw new ApiError(400, "invalid", "Missing authorization code.");
    const response = await request(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code: req.query.code,
          redirect_uri: config.redirectUri,
          code_verifier: box.open(
            pending.verifier_ciphertext,
            `oauth:${pending.user_id}`,
          ),
        }).toString(),
      },
    );
    const token = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      token_type?: unknown;
      scope?: unknown;
      expires_in?: unknown;
    } | null;
    if (
      !response.ok ||
      !token ||
      typeof token.access_token !== "string" ||
      !token.access_token ||
      typeof token.token_type !== "string" ||
      token.token_type.toLowerCase() !== "bearer"
    )
      throw new ApiError(
        400,
        "authorization_failed",
        "GitHub authorization failed. Try connecting again.",
      );
    // An existing grant may contain broader scopes even when none is requested.
    if (typeof token.scope !== "string" || token.scope.trim() !== "")
      throw new ApiError(
        400,
        "excess_scope",
        "This GitHub grant has extra permissions. Revoke the old grant and reconnect with public read-only access.",
      );
    const username = await githubUser(token.access_token);
    if (
      token.expires_in !== undefined &&
      (typeof token.expires_in !== "number" ||
        !Number.isSafeInteger(token.expires_in) ||
        token.expires_in <= 0)
    )
      throw new ApiError(
        400,
        "authorization_failed",
        "GitHub returned an invalid token lifetime.",
      );
    const expires =
      token.expires_in === undefined
        ? null
        : new Date(now().getTime() + Number(token.expires_in) * 1000);
    if (expires && (!Number.isFinite(expires.getTime()) || expires <= now()))
      throw new ApiError(
        400,
        "authorization_failed",
        "GitHub returned an invalid token lifetime.",
      );
    await transaction(db, async (c) => {
      const current = (
        await c.query(
          "SELECT oauth_generation FROM users WHERE id=$1 FOR UPDATE",
          [pending.user_id],
        )
      ).rows[0];
      if (!current || current.oauth_generation !== pending.generation)
        throw new ApiError(
          400,
          "invalid_state",
          "This connection attempt was cancelled or replaced. Try again.",
        );
      await saveConnection(
        c,
        box,
        pending.user_id,
        "github",
        username,
        token.access_token as string,
        expires,
      );
    });
    res.redirect(
      `${options.frontendOrigin ?? "http://localhost:5173"}/profile/connections?github=connected`,
    );
  });
  r.use(
    requireAuth(createUserStore(db), createTokenService(options.jwtSecret)),
    express.json({ limit: "8kb" }),
  );
  r.get("/", async (_req, res) => {
    await db.query(
      "UPDATE service_connections SET status='stale',updated_at=now() WHERE user_id=$1 AND status='connected' AND expires_at<=$2",
      [res.locals.user.id, now()],
    );
    const rows = (
      await db.query(
        `SELECT provider,account_name AS "accountName",status,expires_at AS "expiresAt",last_checked_at AS "lastCheckedAt" FROM service_connections WHERE user_id=$1 ORDER BY provider`,
        [res.locals.user.id],
      )
    ).rows;
    res.json({
      githubAvailable: !!config && !!box,
      wakatimeAvailable: !!box,
      connections: rows.map((c) => ({
        ...c,
        alert:
          c.status === "stale"
            ? "Reconnect to resume syncing. Saved activity has been kept."
            : null,
      })),
    });
  });
  r.post("/github/start", async (_req, res) => {
    const { config, box } = configured();
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(32).toString("base64url");
    await transaction(db, async (c) => {
      const generation = (
        await c.query(
          "UPDATE users SET oauth_generation=oauth_generation+1 WHERE id=$1 RETURNING oauth_generation",
          [res.locals.user.id],
        )
      ).rows[0].oauth_generation;
      await c.query(
        "DELETE FROM oauth_states WHERE user_id=$1 OR expires_at<=$2",
        [res.locals.user.id, now()],
      );
      await c.query(
        "INSERT INTO oauth_states(state_hash,user_id,verifier_ciphertext,expires_at,generation) VALUES($1,$2,$3,$4,$5)",
        [
          digest(state),
          res.locals.user.id,
          box.seal(verifier, `oauth:${res.locals.user.id}`),
          new Date(now().getTime() + 600000),
          generation,
        ],
      );
    });
    res.cookie(cookieName, state, cookieOptions);
    const url = new URL("https://github.com/login/oauth/authorize");
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      scope: "",
      state,
      code_challenge: digest(verifier),
      code_challenge_method: "S256",
    }).toString();
    res.json({ url: url.toString() });
  });
  r.put("/wakatime", async (req, res) => {
    if (!box)
      throw new ApiError(503, "not_configured", "WakaTime is unavailable.");
    const token: unknown = req.body?.token;
    if (typeof token !== "string" || !/^[!-~]{1,1024}$/.test(token))
      throw new ApiError(
        400,
        "invalid_token",
        "Enter a valid WakaTime OAuth token.",
      );
    let days;
    try {
      days = await collectWakaTime(token, "", "", now());
    } catch (error) {
      if (error instanceof ApiError && error.kind === "stale")
        throw new ApiError(400, "invalid_token", error.message);
      throw error;
    }
    const user = res.locals.user.id;
    await transaction(db, async (c) => {
      await saveConnection(c, box, user, "wakatime", "WakaTime", token);
      await saveProductivityTotals(c, user, "wakatime", days);
    });
    res.status(204).end();
  });
  r.post("/wakatime/sync", async (_req, res) => {
    if (!box)
      throw new ApiError(503, "not_configured", "WakaTime is unavailable.");
    await syncProductivity(
      db,
      box,
      res.locals.user.id,
      "wakatime",
      now(),
      collectWakaTime,
    );
    res.status(204).end();
  });
  r.post("/github/sync", async (_req, res) => {
    const { box } = configured();
    await syncProductivity(
      db,
      box,
      res.locals.user.id,
      "github",
      now(),
      collectGithub,
    );
    res.status(204).end();
  });
  r.post("/github/check", async (_req, res) => {
    const { box } = configured();
    const user = res.locals.user.id;
    const row = (
      await db.query(
        "SELECT token_ciphertext,status,expires_at FROM service_connections WHERE user_id=$1 AND provider='github'",
        [user],
      )
    ).rows[0];
    if (!row?.token_ciphertext || row.status === "disconnected")
      throw new ApiError(409, "unlinked", "Connect GitHub first.");
    if (row.status === "stale" || (row.expires_at && row.expires_at <= now())) {
      await markConnectionStale(db, user, "github", row.token_ciphertext);
      throw new ApiError(
        409,
        "stale",
        "Reconnect GitHub. Saved activity has been kept.",
      );
    }
    try {
      const account = await githubUser(
        box.open(row.token_ciphertext, `${user}:github`),
      );
      await db.query(
        "UPDATE service_connections SET last_checked_at=$3 WHERE user_id=$1 AND provider='github' AND token_ciphertext=$2",
        [user, row.token_ciphertext, now()],
      );
      res.json({ status: "connected", accountName: account });
    } catch (e) {
      if (e instanceof ApiError && e.kind === "stale") {
        await markConnectionStale(db, user, "github", row.token_ciphertext);
        throw new ApiError(
          409,
          "stale",
          "Reconnect GitHub. Saved activity has been kept.",
        );
      }
      throw e;
    }
  });
  r.delete("/:provider", async (req, res) => {
    if (!["github", "wakatime"].includes(req.params.provider))
      throw new ApiError(404, "not_found", "Connection not found.");
    await transaction(db, async (c) => {
      await c.query(
        "UPDATE users SET oauth_generation=oauth_generation+1 WHERE id=$1",
        [res.locals.user.id],
      );
      await c.query(
        "UPDATE service_connections SET token_ciphertext=NULL,status='disconnected',expires_at=NULL,updated_at=now() WHERE user_id=$1 AND provider=$2",
        [res.locals.user.id, req.params.provider],
      );
      if (req.params.provider === "github")
        await c.query("DELETE FROM oauth_states WHERE user_id=$1", [
          res.locals.user.id,
        ]);
    });
    res.status(204).end();
  });
  return r;
}
