# Sprint 2 implementation and handoff

Scope confirmed by Matias on November 29, 2026: his eight `2-` backend tasks plus backend work for the four approved features. This is an implementation record, not a claim of teammate review, merge, scrum attendance, or course submission.

## Requirement mapping

| Issue | Delivered implementation | Verification |
| --- | --- | --- |
| #49 / 2-02 | AES-256-GCM secret storage with a separate 32-byte key, random nonces, and user/provider binding; tokens are excluded from all API responses | Ciphertext tampering, cross-user substitution, database encryption, response inspection |
| #50 / 2-03 | GitHub OAuth authorization code flow, empty scope (public read-only), PKCE, expiring single-use state and browser binding | Injected provider exercises callback, PKCE, state expiry/replay, isolation, and rejection of broader existing grants |
| #53 / 2-06 | Expired/revoked connections become stale; the Profile card displays a reconnect alert; activity remains stored | 401, expiry, outage, disconnect, and persistence tests |
| #55 / 2-08 | Indexed daily totals, transactionally maintained on solve changes; dashboard queries completed-day totals with exact partial-day boundaries | Repeated/late solves, rollback, rolling/weekly boundaries, 5,000-solve API latency check |
| #58 / 2-11 | Create/join/leave groups, unique random codes, creator code rotation, membership interval history | Outsider access, concurrent joins, obsolete codes, transfer on creator departure, empty-group archive |
| #59 / 2-12 | Active-member leaderboard using the existing weekly scoring and tie rule | Membership filtering, ranking after leaving, badges |
| #64 / 2-17 | Atomic upvote toggle, no self-votes, two-level comments, owner deletion with placeholders | Locked users, self-votes, simultaneous toggles, cross-post parents, depth limit, ownership |
| #65 / 2-18 | Votes by default, newest, or time/space complexity; stable ordering before pagination | Sort order, offset, invalid sort |
| #91 | Per-user weekly goals and optional difficulty targets; existing settings and ring consume the API | Persistence, isolation, validation, fresh-browser goal test |
| #92 | Seven trailing daily buckets, current-week buckets for the existing UI, and recorded daily/weekly streaks | Empty history, zero days, late syncs, local/UTC boundaries, DST, interrupted streaks |
| #93 | Persistent one-way follows, followers, friends rankings/streaks, and existing league interface connected to groups | Self/duplicate follows, one-way isolation, scoped rankings, separate-browser membership |
| #94 | Pattern/color badge persistence and badge data on rankings | Allowlist validation, isolation, default and saved badge retrieval |

The eight original backend tasks total 23 points. The four additions retain their existing unestimated status. The implementation uses Santiago's existing `Santiago_Ramirez-2-19-votes-comments` UI commit (`d7b99e2aa3db673322083a4e59a2b4167388c473`); the published branch preserves that original commit in its history. His screens and designs are not claimed as Matias's work. Service adapters replace local browser storage and sample players/activity with authenticated APIs.

## API contracts

All routes below require a valid StackSprint bearer token except the GitHub callback. Every user identity comes from that token. Errors use `{error, kind}`. Read responses are not cached.

| Method / route | Contract |
| --- | --- |
| GET, PUT, DELETE `/api/me/goal` | `{total,easy,medium,hard}`; GET and DELETE return 204 when unset/removed |
| GET, PUT `/api/me/badge` | `{pattern,primary,secondary}`; default solid/purple/white |
| GET, PUT `/api/me/timezone` | `{timezone}`; valid IANA zone, default UTC |
| GET `/api/dashboard/activity?tz=America/New_York` | `today`, trailing-seven `days`, Monday–Sunday `weekDays`, streaks, `trackedSince`, `historyComplete:false`, `timeZone`; 409 if unlinked |
| GET `/api/dashboard/productivity?range=week\|30d` | Stored GitHub commit counts and IDE seconds, separately from LeetCode scores |
| GET, POST `/api/groups` | Membership summaries; create with `{name}` (1–40 characters) |
| POST `/api/groups/join` | `{code}`; case/space normalized; invalid/old code 404, duplicate membership 409 |
| GET `/api/groups/:id` | `{id,name,joinCode,isCreator,members}`; nonmembers receive 404 |
| GET `/api/groups/:id/leaderboard` | Member-only weekly ranking |
| POST `/api/groups/:id/leave` | 204; interval history retained |
| POST `/api/groups/:id/code` | Creator only; `{joinCode}` |
| GET, POST `/api/friends` | Following list; follow with `{username}` (linked LeetCode name) |
| GET `/api/friends/followers` | Followers list |
| DELETE `/api/friends/:userId` | Idempotent unfollow, 204 |
| GET `/api/leaderboard?scope=friends` | Existing board shape, limited to self and followed users |
| GET `/api/friends/streaks` | `{top,you,followingCount}` using each member's saved timezone |
| POST `/api/problems/:slug/posts/:id/vote` | `{votes,voted}`; self-vote 403 |
| GET, POST `/api/problems/:slug/posts/:id/comments` | Threads or create with `{body,parentId?}`; 1–1000 characters, one reply level |
| DELETE `/api/problems/:slug/posts/:id/comments/:commentId` | Owner only, 204; tombstone retains thread context |
| GET `/api/problems/:slug/posts?sort=votes\|newest\|complexity&offset=0` | 50 posts; responses also contain votes, viewer's vote and live comment count |
| GET `/api/connections` | Configuration availability and safe connection status/alerts, never tokens |
| POST `/api/connections/github/start` | `{url}` and HttpOnly/SameSite OAuth cookie; navigate to the returned URL |
| GET `/api/connections/github/callback` | Provider callback validates state/cookie/PKCE and redirects to /profile/connections |
| POST `/api/connections/github/check` | Check token validity; 409 stale versus 503 temporary provider failure |
| DELETE `/api/connections/:provider` | Remove local credentials, keep saved activity; provider is github or wakatime |

## Behavior decisions

- Goals use Monday 00:00 UTC, matching scores. Total is 1–100. Optional difficulty targets are minimums within the total; their sum cannot exceed it. Zero means no target. Edits apply immediately; goals persist across weeks while progress resets.
- Activity uses calendar days in the requested/saved timezone, while storage remains UTC. A day/week with at least one recorded distinct solve is active. An unfinished current day/week does not break the preceding streak. Recent LeetCode history is incomplete: these are observed streaks, not certified lifetime activity. The API returns seven trailing days to meet #92 and separate current-week buckets to preserve Santiago's layout.
- Leagues are the groups in #58/#59, with weekly points and the existing earliest-score tie-break. No promotion/demotion tiers were specified; none are invented. The oldest active member takes over if the creator leaves. The last departure archives the group and invalidates its code; past membership intervals remain.
- Following is one-way, as defined by Santiago's existing interface. Rankings never reveal email addresses. Friends' streaks use saved timezones, default UTC; Profile can save the device timezone; both the activity card and friends boards use that saved preference. An explicit API `tz` query is a read-only override.
- Votes/comments retain the permanent solve gate. Deletion replaces comment text with an empty tombstone, preserving replies. No rendered HTML is accepted. Sorting uses fastest time complexity, then least space, then votes/newest as tie-breakers.

## Setup and integration boundaries

Apply `npm run db:migrate` before starting the updated app. The migration adds tables and a submissions trigger and backfills existing solve totals. It preserves existing accounts/posts. Rollback removes Sprint 2 data; use rollback only in disposable development databases.

GitHub setup requires a registered OAuth application and these **server-only** variables:

```dotenv
CONNECTION_ENCRYPTION_KEY=<base64 of 32 random bytes>
GITHUB_CLIENT_ID=<OAuth application client ID>
GITHUB_CLIENT_SECRET=<OAuth application client secret>
GITHUB_REDIRECT_URI=http://localhost:5173/api/connections/github/callback
```

Generate the encryption key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` and store it privately, separately from JWT_SECRET. Back it up securely; replacing it without migrating ciphertext makes old credentials unreadable. Use HTTPS for hosted callbacks. Keep the callback on the same public frontend origin (the Vite `/api` proxy handles local development) so the browser-bound cookie accompanies the callback. A user starts a new connection after a failed or expired attempt.

Connections are explicitly unavailable when credentials are absent. Live consent requires the app owner's OAuth configuration; automated tests use a fake provider and do not certify a live authorization. No real provider credentials are committed or returned to the browser. Existing grants with broader permissions are rejected. See GitHub's [OAuth flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) and [scope definitions](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps).

Hussain's GitHub/WakaTime collection and scheduler (#51, #52, #57) are separate assignments. Their integration points are `saveConnection`, `markConnectionStale`, and `saveProductivityTotals` in `backend/src/sprint2/connections.ts`. Save validated daily totals inside the connector transaction; retries replace a date's totals rather than incrementing them. Token-revocation handlers must pass the ciphertext they actually used so an old failure cannot stale a newly reconnected credential. External productivity never contributes to LeetCode points. This PR does not claim those collectors, scheduled sync, weekly locking/archive (#62/#63), ownership proof (#75), or all teammates' Sprint 2 tasks are complete.

## Verification and completion gate

Local verification on November 29, 2026: lint, formatting, backend/frontend TypeScript checks, and both production builds passed. All 35 backend unit tests that do not start an HTTP server passed, including the six new Sprint 2 unit tests. Playwright discovers all four browser tests.

Published in [PR #101](https://github.com/Santi852/Cen3031-Proj-1/pull/101). [CI run #39](https://github.com/Santi852/Cen3031-Proj-1/actions/runs/46356362501) passed on November 29, 2026 (America/New_York), for implementation commit `eb0e1fefdee2629e47178765a907d0995bde459a`: lint, formatting, both type checks and builds, all 37 unit/HTTP tests, migrations, all 56 PostgreSQL/API tests (including 16 new Sprint 2 tests), and all four Chromium browser tests (including two new persistence tests). The published tree was verified to exactly match the locally checked source. Remote CI supplied the server and PostgreSQL environment unavailable in the local workspace.

Run `npm run check`, migrations, `npm run test:db`, and `npm run test:e2e` on Node 22/PostgreSQL 17. New integration tests use temporary schemas; browser tests use isolated accounts/contexts. They cover the table above plus compatibility with Sprint 1. The dashboard latency check covers an API response with 5,000 solves, not a guarantee for every deployment or an end-to-end production page timing.

The eight assigned issues (#49, #50, #53, #55, #58, #59, #64, #65) are In review. Keep them open until the reviewed changes are merged and verified. At least one approving teammate review is required by `CONTRIBUTING.md`; CI does not replace that review. Live GitHub consent still needs the OAuth configuration described above. Course reports, attendance, peer approvals, and submission have not been fabricated or submitted by this work.
