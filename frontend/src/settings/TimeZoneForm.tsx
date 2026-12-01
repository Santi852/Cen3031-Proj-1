import { useState, type FormEvent } from "react";
import ErrorMessage from "../components/ErrorMessage";
import { useTimeZone } from "./useTimeZone";

const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];

export default function TimeZoneForm() {
  const { timeZone, ready, saveTimeZone } = useTimeZone();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = new FormData(e.currentTarget).get("timeZone");
    if (typeof value !== "string") return;
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      await saveTimeZone(value);
      setSaved(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save time zone.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="profile-card">
      <h3>Local dates</h3>
      <p>
        Daily activity and friends’ streaks use this time zone. Weekly scores
        and goals use UTC.
      </p>
      <form className="auth-form" onSubmit={(e) => void save(e)}>
        <div className="form-field">
          <label htmlFor="time-zone">Time zone</label>
          <select
            id="time-zone"
            name="timeZone"
            key={timeZone}
            defaultValue={timeZone}
            disabled={!ready || saving}
            onChange={() => setSaved(false)}
          >
            {!zones.includes(timeZone) && (
              <option value={timeZone}>{timeZone}</option>
            )}
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </div>
        <button className="button button-primary" disabled={!ready || saving}>
          {saving ? "Saving…" : "Save time zone"}
        </button>
        {saved && <p role="status">Time zone saved.</p>}
        {error && <ErrorMessage message={error} />}
      </form>
    </section>
  );
}
