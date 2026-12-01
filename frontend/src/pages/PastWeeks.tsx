import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { useMyBadge } from "../badge/useMyBadge";
import EmptyState from "../components/EmptyState";
import ErrorMessage from "../components/ErrorMessage";
import LeaderboardRow from "../components/LeaderboardRow";
import Loading from "../components/Loading";
import PlayerSheet from "../friends/PlayerSheet";
import { openFriends } from "../friends/openFriends";
import { ApiError } from "../leetcode/apiClient";
import {
  getArchivedBoard,
  getArchivedWeeks,
  weekLabel,
  type ArchiveBoard,
  type ArchivedBoard,
  type ArchivedWeek,
} from "../leetcode/archiveService";
import type { LeaderboardEntry } from "../leetcode/leaderboardService";

type Weeks =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; weeks: ArchivedWeek[] };

// The outcome of one board request. `key` says which week + board it
// answers, so a slow answer for the previous pick is never shown as this one.
type Result =
  | { key: string; ok: true; board: ArchivedBoard }
  | { key: string; ok: false; message: string };

const boardKey = (week: string, b: ArchiveBoard) =>
  `${week}|${b.scope === "group" ? b.id : b.scope}`;

// Past weekly leaderboards (2-16): step through locked weeks with ‹ ›, then
// pick Global, Friends or one of your leagues. /social/history
export default function PastWeeks() {
  const { user } = useAuth();
  const { badge: myBadge } = useMyBadge(user?.id);
  const [weeks, setWeeks] = useState<Weeks>({ status: "loading" });
  const [weekRetries, setWeekRetries] = useState(0);
  // 0 = the most recent locked week; bigger = further back.
  const [index, setIndex] = useState(0);
  const [board, setBoard] = useState<ArchiveBoard>({ scope: "global" });
  const [result, setResult] = useState<Result | null>(null);
  const [boardRetries, setBoardRetries] = useState(0);
  // Leagues from the last answer, so the picker doesn't blink while the
  // next week loads.
  const [leagues, setLeagues] = useState<ArchivedBoard["leagues"]>([]);
  const [player, setPlayer] = useState<LeaderboardEntry | null>(null);

  useEffect(() => {
    let cancelled = false;
    getArchivedWeeks().then(
      (list) => {
        if (!cancelled) setWeeks({ status: "ready", weeks: list });
      },
      (err: unknown) => {
        if (cancelled) return;
        setWeeks({
          status: "error",
          message:
            err instanceof Error ? err.message : "Couldn't load past weeks.",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [weekRetries]);

  const week =
    weeks.status === "ready" ? (weeks.weeks[index]?.weekStart ?? null) : null;

  useEffect(() => {
    if (!week) return;
    let cancelled = false;
    const key = boardKey(week, board);
    getArchivedBoard(week, board).then(
      (next) => {
        if (cancelled) return;
        setResult({ key, ok: true, board: next });
        setLeagues(next.leagues);
      },
      (err: unknown) => {
        if (cancelled) return;
        // Stepping to a week before you joined the league you're looking
        // at: fall back to Global instead of showing an error.
        if (
          board.scope === "group" &&
          err instanceof ApiError &&
          err.status === 404
        ) {
          setBoard({ scope: "global" });
          return;
        }
        setResult({
          key,
          ok: false,
          message:
            err instanceof Error ? err.message : "Couldn't load that week.",
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [week, board, boardRetries]);

  const back = (
    <Link to="/social" className="back-link">
      ← Social
    </Link>
  );

  if (weeks.status === "loading") {
    return (
      <section className="league past-weeks">
        {back}
        <Loading label="Loading past weeks…" />
      </section>
    );
  }
  if (weeks.status === "error") {
    return (
      <section className="league past-weeks">
        {back}
        <ErrorMessage
          message={weeks.message}
          onRetry={() => {
            setWeeks({ status: "loading" });
            setWeekRetries((n) => n + 1);
          }}
        />
      </section>
    );
  }
  if (!week) {
    return (
      <section className="league past-weeks">
        {back}
        <EmptyState
          title="No past weeks yet"
          message="Each week locks Sunday at 23:59 UTC. Its final standings show up here after that."
        />
      </section>
    );
  }

  const list = weeks.weeks;
  const current =
    result && result.key === boardKey(week, board) ? result : null;
  const shown = current ?? result; // keep the old list up while loading
  const selectedLeague = board.scope === "group" ? board.id : "";

  let body;
  if (shown && !shown.ok) {
    body = (
      <ErrorMessage
        message={shown.message}
        onRetry={() => setBoardRetries((n) => n + 1)}
      />
    );
  } else if (!shown) {
    body = <Loading label="Loading that week…" />;
  } else if (shown.board.entries.length === 0) {
    body = <p className="league-note">Nobody was ranked that week.</p>;
  } else {
    const { entries } = shown.board;
    body = (
      <>
        <ol className="leaderboard-list">
          {entries.map((entry) => (
            <LeaderboardRow
              key={entry.userId}
              entry={entry}
              isYou={entry.userId === user?.id}
              myBadge={myBadge}
              onPlayerClick={setPlayer}
            />
          ))}
        </ol>
        {board.scope === "friends" && entries.length === 1 && (
          <p className="league-note">
            Just you.{" "}
            <button
              type="button"
              className="text-button"
              onClick={() => openFriends()}
            >
              Find friends
            </button>{" "}
            to compare weeks.
          </p>
        )}
      </>
    );
  }

  return (
    <section className="league past-weeks" aria-labelledby="past-weeks-title">
      {back}
      <h2 id="past-weeks-title" className="visually-hidden">
        Past weeks
      </h2>

      <header className="league-header past-weeks-header">
        {/* Older is on the left, like reading a calendar. */}
        <button
          type="button"
          className="icon-button"
          aria-label="Previous week"
          disabled={index >= list.length - 1}
          onClick={() => setIndex((i) => i + 1)}
        >
          ‹
        </button>
        <div className="past-weeks-week">
          {/* aria-live so screen readers hear the new week after a tap. */}
          <p className="past-weeks-label" aria-live="polite">
            {weekLabel(week)}
          </p>
          <p className="league-meta">Final standings</p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Next week"
          disabled={index === 0}
          onClick={() => setIndex((i) => i - 1)}
        >
          ›
        </button>
      </header>

      <div className="league-board" aria-busy={!current}>
        <div className="past-weeks-boards">
          <div className="range-toggle" role="group" aria-label="Leaderboard">
            {(["global", "friends"] as const).map((scope) => (
              <button
                key={scope}
                type="button"
                className="range-toggle-option"
                aria-pressed={board.scope === scope}
                onClick={() => {
                  if (board.scope !== scope) setBoard({ scope });
                }}
              >
                {scope === "global" ? "Global" : "Friends"}
              </button>
            ))}
          </div>
          {leagues.length > 0 && (
            <select
              className={`past-weeks-league${selectedLeague ? " is-selected" : ""}`}
              aria-label="League"
              value={selectedLeague}
              onChange={(e) =>
                setBoard(
                  e.target.value
                    ? { scope: "group", id: e.target.value }
                    : { scope: "global" },
                )
              }
            >
              <option value="">League…</option>
              {leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {body}
      </div>

      {player && (
        <PlayerSheet player={player} onClose={() => setPlayer(null)} />
      )}
    </section>
  );
}
