import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "../leetcode/apiClient";

type Status = {
  wakatimeAvailable: boolean;
  connections: { provider: string; status: string; alert: string | null }[];
};

export default function WakaTimeConnection() {
  const [data, setData] = useState<Status>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<Status>("/connections").then(
      (value) => {
        if (active) setData(value);
      },
      () => {
        if (active) setError("Could not load WakaTime.");
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function update(method: "PUT" | "POST" | "DELETE", token?: string) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(
        method === "POST"
          ? "/connections/wakatime/sync"
          : "/connections/wakatime",
        {
          method,
          ...(token ? { body: { token } } : {}),
        },
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not update WakaTime.",
      );
    } finally {
      const status = await apiFetch<Status>("/connections").catch(() => null);
      if (status) setData(status);
      setBusy(false);
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = new FormData(event.currentTarget).get("token");
    event.currentTarget.reset();
    if (typeof token === "string" && token.trim())
      void update("PUT", token.trim());
  }

  const connection = data?.connections.find(
    (item) => item.provider === "wakatime",
  );
  return (
    <section className="profile-card" aria-labelledby="wakatime-heading">
      <h3 id="wakatime-heading">WakaTime</h3>
      {error && <p role="alert">{error}</p>}
      {connection?.alert && <p role="status">{connection.alert}</p>}
      <p>
        {data
          ? connection?.status === "connected"
            ? "Connected"
            : "Not connected"
          : "Loading connection…"}
      </p>
      {data && !data.wakatimeAvailable && (
        <p>WakaTime is currently unavailable.</p>
      )}
      {data?.wakatimeAvailable && connection?.status !== "connected" && (
        <form onSubmit={connect} className="auth-form">
          <div className="form-field">
            <label htmlFor="wakatime-token">
              Personal WakaTime OAuth token
            </label>
            <input
              id="wakatime-token"
              name="token"
              type="password"
              autoComplete="off"
              maxLength={1024}
              required
              disabled={busy}
            />
          </div>
          <button className="button button-secondary" disabled={busy}>
            Connect WakaTime
          </button>
        </form>
      )}
      {connection?.status === "connected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void update("POST")}
        >
          Sync coding activity
        </button>
      )}
      {connection && connection.status !== "disconnected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void update("DELETE")}
        >
          Disconnect WakaTime
        </button>
      )}
    </section>
  );
}
