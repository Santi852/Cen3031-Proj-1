import { useEffect, useState } from "react";
import { apiFetch } from "../leetcode/apiClient";
type Connection = {
  provider: string;
  accountName: string;
  status: string;
  alert: string | null;
};
type Status = { githubAvailable: boolean; connections: Connection[] };
export default function GithubConnection() {
  const [data, setData] = useState<Status | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    apiFetch<Status>("/connections").then(
      (value) => {
        if (active) setData(value);
      },
      () => {
        if (active) setError("Could not load connected services.");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  async function act(action: "start" | "check" | "sync" | "disconnect") {
    setBusy(true);
    setError("");
    try {
      if (action === "start") {
        const result = await apiFetch<{ url: string }>(
          "/connections/github/start",
          { method: "POST" },
        );
        window.location.assign(result.url);
        return;
      }
      await apiFetch(
        action === "disconnect"
          ? "/connections/github"
          : `/connections/github/${action}`,
        { method: action === "disconnect" ? "DELETE" : "POST" },
      );
      setData(await apiFetch<Status>("/connections"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update GitHub.");
      try {
        setData(await apiFetch<Status>("/connections"));
      } catch {
        /* Keep the last known state and the original error. */
      }
    } finally {
      setBusy(false);
    }
  }
  const github = data?.connections.find((c) => c.provider === "github");
  return (
    <section className="profile-card" aria-labelledby="github-heading">
      <h3 id="github-heading">GitHub</h3>
      <p>
        {!data
          ? "Loading connection…"
          : github && github.status !== "disconnected"
            ? `${github.accountName} · ${github.status}`
            : "Not connected"}
      </p>
      {github?.alert && <p role="status">{github.alert}</p>}
      {error && <p role="alert">{error}</p>}
      {data && !data.githubAvailable && (
        <p>GitHub connection is currently unavailable.</p>
      )}
      {data?.githubAvailable && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void act("start")}
        >
          {github?.status === "stale" ? "Reconnect GitHub" : "Connect GitHub"}
        </button>
      )}
      {github?.status === "connected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void act("check")}
        >
          Check connection
        </button>
      )}
      {github?.status === "connected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void act("sync")}
        >
          Sync public commits
        </button>
      )}
      {github && github.status !== "disconnected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void act("disconnect")}
        >
          Disconnect GitHub
        </button>
      )}
    </section>
  );
}
