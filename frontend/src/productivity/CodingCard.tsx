import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import ErrorMessage from "../components/ErrorMessage";
import InfoTip from "../components/InfoTip";
import Loading from "../components/Loading";
import RangeToggle from "../components/RangeToggle";
import {
  find,
  getConnections,
  type Connection,
} from "../connections/connectionService";
import type { DashboardRange } from "../leetcode/dashboardService";
import {
  barLabel,
  barPercent,
  chartMaxHours,
  fillDays,
  formatDuration,
  longDate,
  rangeDays,
  type ProductivityDay,
} from "./productivity";
import { getProductivity, type Productivity } from "./productivityService";

type Loaded = {
  range: DashboardRange;
  github: Connection | null;
  wakatime: Connection | null;
  data: Productivity;
};

// GitHub commits + IDE time, and a bar per day of IDE time (2-09). Its own
// card with its own range, loading and error, so a problem with GitHub or
// WakaTime never hides the LeetCode numbers.
export default function CodingCard({ reloadKey }: { reloadKey: number }) {
  const [range, setRange] = useState<DashboardRange>("week");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retries, setRetries] = useState(0);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getConnections(), getProductivity(range)]).then(
      ([connections, data]) => {
        if (cancelled) return;
        setLoaded({
          range,
          github: find(connections, "github"),
          wakatime: find(connections, "wakatime"),
          data,
        });
        setError(null);
      },
      (err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Something went wrong.");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [range, reloadKey, retries]);

  // The previous range stays on screen while the new one loads, so the
  // card doesn't jump; aria-busy tells screen readers it's updating.
  const loading = loaded?.range !== range && !error;

  let body;
  if (error) {
    body = (
      <ErrorMessage message={error} onRetry={() => setRetries((n) => n + 1)} />
    );
  } else if (!loaded) {
    body = <Loading label="Loading your coding activity…" />;
  } else if (!loaded.github && !loaded.wakatime) {
    body = (
      <div className="coding-invite">
        <p>
          Connect GitHub and WakaTime to see your commits and time in your
          editor next to your solves.
        </p>
        <Link to="/profile/connections" className="button button-primary">
          Connect
        </Link>
      </div>
    );
  } else {
    const { github, wakatime, data } = loaded;
    const days = fillDays(rangeDays(loaded.range, new Date()), data.days);
    body = (
      <>
        <dl className="coding-stats">
          <StatTile
            label="Commits"
            value={github ? String(data.githubCommits) : null}
            connection={github}
            service="GitHub"
          />
          <StatTile
            label="IDE time"
            value={wakatime ? formatDuration(data.ideSeconds) : null}
            connection={wakatime}
            service="WakaTime"
          />
        </dl>
        {wakatime && <IdeChart days={days} />}
      </>
    );
  }

  return (
    <section
      className="dashboard-card"
      aria-labelledby="coding-card-title"
      aria-busy={loading}
    >
      <header className="dashboard-card-header">
        <div>
          <h3 id="coding-card-title">Coding</h3>
          <p className="dashboard-card-subtitle">GitHub and WakaTime</p>
        </div>
        <div className="dashboard-card-actions">
          <RangeToggle value={range} onChange={setRange} />
          <InfoTip label="About coding activity">
            <p>
              <strong>Commits</strong> are your daily commits to public GitHub
              repositories you can access, on their default branch.
            </p>
            <p>
              <strong>IDE time</strong> is the time WakaTime recorded in your
              editor.
            </p>
            <p>
              Both sync every 6 hours. Days use UTC, like the leaderboard. None
              of this changes your points.
            </p>
          </InfoTip>
        </div>
      </header>
      {body}
    </section>
  );
}

// One number with its label. When the service isn't connected the tile
// becomes a link to connect it; when it's stale, the number still shows
// (saved data is kept) with a nudge to reconnect.
function StatTile({
  label,
  value,
  connection,
  service,
}: {
  label: string;
  value: string | null;
  connection: Connection | null;
  service: string;
}) {
  return (
    <div className="coding-stat">
      <dt>{label}</dt>
      {value === null ? (
        <dd className="coding-stat-connect">
          <Link to="/profile/connections">Connect {service}</Link>
        </dd>
      ) : (
        <dd>
          <span className="coding-stat-value">{value}</span>
          {connection?.status === "stale" && (
            <Link to="/profile/connections" className="coding-stat-stale">
              Reconnect {service}
            </Link>
          )}
        </dd>
      )}
    </div>
  );
}

// IDE time per day as bars. Built from plain elements (no chart library):
// a list of days, each with a bar whose height is its share of the chart's
// top value. Each day also has hidden text, so a screen reader hears
// "Monday, Dec 1: 2h 05m" instead of a picture.
function IdeChart({ days }: { days: ProductivityDay[] }) {
  const max = chartMaxHours(days);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <figure className="ide-chart">
      <figcaption className="ide-chart-caption">
        IDE time per day
        <span className="ide-chart-max" aria-hidden="true">
          {max}h
        </span>
      </figcaption>
      <ol
        className="ide-chart-bars"
        data-count={days.length}
        style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}
      >
        {days.map((day, i) => {
          const upcoming = day.date > today;
          const label = barLabel(day.date, i, days.length);
          const text = upcoming
            ? `${longDate(day.date)}: not yet`
            : `${longDate(day.date)}: ${formatDuration(day.ideSeconds)}`;
          return (
            <li
              key={day.date}
              className={`ide-chart-day${day.date === today ? " is-today" : ""}${upcoming ? " is-upcoming" : ""}`}
              title={text}
            >
              <span className="ide-chart-track">
                <span
                  className="ide-chart-bar"
                  style={{
                    height: `${barPercent(day.ideSeconds, max)}%`,
                  }}
                />
              </span>
              <span className="ide-chart-label" aria-hidden="true">
                {label ?? ""}
              </span>
              <span className="visually-hidden">{text}</span>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}
