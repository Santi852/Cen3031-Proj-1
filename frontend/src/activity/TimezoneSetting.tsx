import { useEffect, useState } from "react";
import { apiFetch } from "../leetcode/apiClient";
export default function TimezoneSetting() {
  const [zone, setZone] = useState<string | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    apiFetch<{ timezone: string }>("/me/timezone").then(
      (value) => {
        if (active) setZone(value.timezone);
      },
      () => {
        if (active) setError("Could not load your activity timezone.");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  async function saveDeviceTimezone() {
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<{ timezone: string }>("/me/timezone", {
        method: "PUT",
        body: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      });
      setZone(result.timezone);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save your timezone.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="profile-card" aria-labelledby="timezone-heading">
      <h3 id="timezone-heading">Activity timezone</h3>
      <p>{zone ?? "Loading…"}</p>
      <p>
        Daily activity and friends’ streaks use this timezone. Weekly scores and
        goals use UTC.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => void saveDeviceTimezone()}
      >
        Use device timezone
      </button>
    </section>
  );
}
