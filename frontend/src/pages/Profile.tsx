import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import HelpSheet from "../components/HelpSheet";
import { useApiStatus } from "../components/useApiStatus";
import {
  find,
  getConnections,
  type Connections,
} from "../connections/connectionService";
import GoalSettings from "../goals/GoalSettings";
import { useWeeklyGoal } from "../goals/useWeeklyGoal";
import { getLinkedAccount } from "../leetcode/linkService";
import TimeZoneForm from "../settings/TimeZoneForm";

export default function Profile() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { status: apiStatus } = useApiStatus();
  const weeklyGoal = useWeeklyGoal(user?.id);
  // undefined until the server answers, null if nothing is linked.
  const [leetcodeUsername, setLeetcodeUsername] = useState<
    string | null | undefined
  >(undefined);
  const [linkError, setLinkError] = useState(false);
  const [connections, setConnections] = useState<Connections | null>(null);
  // Help used to be in the top bar; Friends took that spot (#93).
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getLinkedAccount().then(
      (account) => {
        if (!cancelled) setLeetcodeUsername(account?.username ?? null);
      },
      () => {
        if (!cancelled) setLinkError(true);
      },
    );
    getConnections().then(
      (data) => {
        if (!cancelled) setConnections(data);
      },
      () => {}, // the row still links to the page, which shows the error
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // A broken token is easy to miss on its own page, so Profile calls it out.
  const staleNames = (["github", "wakatime"] as const)
    .filter((p) => find(connections, p)?.status === "stale")
    .map((p) => (p === "github" ? "GitHub" : "WakaTime"));
  const stale = staleNames.length ? staleNames.join(" and ") : null;

  function connectionSummary() {
    if (linkError) return "Couldn't load";
    if (leetcodeUsername === undefined) return "Loading…";
    const linked = [leetcodeUsername ? "LeetCode" : null];
    if (find(connections, "github")) linked.push("GitHub");
    if (find(connections, "wakatime")) linked.push("WakaTime");
    const names = linked.filter(Boolean);
    return names.length ? names.join(" · ") : "Nothing connected yet";
  }

  async function handleSignOut() {
    await signOut();
    navigate("/signin");
  }

  return (
    <section>
      {/* Hidden like the Dashboard title: the tab bar shows where you are. */}
      <h2 className="visually-hidden">Profile</h2>

      <div className="profile-card">
        <p className="profile-email">{user?.email}</p>
      </div>

      <GoalSettings {...weeklyGoal} />
      <TimeZoneForm />

      <section className="profile-card" aria-labelledby="connections-heading">
        <div className="profile-row">
          <div>
            <h3 id="connections-heading" className="profile-row-title">
              Connections
            </h3>
            <p className="profile-row-detail">{connectionSummary()}</p>
          </div>
          <Link to="/profile/connections" className="button button-secondary">
            Manage
          </Link>
        </div>
        {stale && (
          <p className="profile-alert" role="alert">
            {stale} needs reconnecting.
          </p>
        )}
      </section>

      <section className="profile-card" aria-labelledby="help-heading">
        <div className="profile-row">
          <div>
            <h3 id="help-heading" className="profile-row-title">
              How StackSprint works
            </h3>
            <p className="profile-row-detail">
              Scoring, syncing, discussions and linking LeetCode.
            </p>
          </div>
          <button
            type="button"
            className="button button-secondary"
            aria-expanded={helpOpen}
            onClick={() => setHelpOpen(true)}
          >
            Open
          </button>
        </div>
      </section>
      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />

      <button
        type="button"
        className="button button-secondary profile-sign-out"
        onClick={() => void handleSignOut()}
      >
        Sign out
      </button>

      <p className="profile-meta">API: {apiStatus}</p>
    </section>
  );
}
