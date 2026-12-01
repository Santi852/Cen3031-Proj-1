import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import ErrorMessage from "../components/ErrorMessage";
import Loading from "../components/Loading";
import {
  checkGithub,
  connectWakatime,
  disconnect,
  find,
  getConnections,
  startGithub,
  sync,
  type Connection,
  type Connections as ConnectionsData,
  type Provider,
} from "../connections/connectionService";
import { getLinkedAccount } from "../leetcode/linkService";

// Connections settings page (2-07): connect, disconnect, status and the
// stale-token alert for every service, in one place. /profile/connections
export default function Connections() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<ConnectionsData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // undefined = still loading, null = not linked.
  const [leetcode, setLeetcode] = useState<string | null | undefined>();
  // GitHub's OAuth round trip lands back here with ?github=connected.
  const [justConnected] = useState(params.get("github") === "connected");

  // State is only set once the request answers, never synchronously inside
  // the effect (the react-hooks lint rule).
  const reload = useCallback(
    () =>
      getConnections().then(
        (next) => {
          setData(next);
          setLoadError(null);
        },
        (err) => {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Couldn't load your connections.",
          );
        },
      ),
    [],
  );

  useEffect(() => {
    void reload();
    getLinkedAccount().then(
      (account) => {
        setLeetcode(account?.username ?? null);
      },
      () => {
        setLeetcode(null);
      },
    );
  }, [reload]);

  function retry() {
    setLoadError(null); // shows the spinner again
    void reload();
  }

  // Drop ?github=connected from the address bar so a refresh doesn't show
  // the message again.
  useEffect(() => {
    if (params.has("github")) setParams({}, { replace: true });
  }, [params, setParams]);

  const github = find(data, "github");
  const wakatime = find(data, "wakatime");

  return (
    <section className="connections" aria-labelledby="connections-title">
      <Link to="/profile" className="back-link">
        ← Profile
      </Link>
      <header className="connections-header">
        <h2 id="connections-title">Connections</h2>
        <p>
          Connected services add commits and coding time to your dashboard. They
          never change your LeetCode points.
        </p>
      </header>

      {justConnected && (
        <p className="connections-banner" role="status">
          GitHub connected.
        </p>
      )}

      <ServiceCard
        name="LeetCode"
        detail="Your solves and weekly points."
        status={
          leetcode === undefined ? undefined : leetcode ? "connected" : null
        }
        account={leetcode ?? undefined}
      >
        {leetcode === null && (
          <Link to="/link-account" className="button button-primary">
            Link
          </Link>
        )}
        {leetcode && (
          <p className="service-note">
            A linked LeetCode account can't be changed.
          </p>
        )}
      </ServiceCard>

      {loadError && !data && (
        <ErrorMessage message={loadError} onRetry={retry} />
      )}
      {!data && !loadError && <Loading label="Loading connections…" />}

      {data && (
        <>
          <ServiceCard
            name="GitHub"
            detail="Daily commit counts. Read-only access to public data."
            status={github?.status ?? null}
            account={github?.accountName}
            alert={github?.alert ?? null}
          >
            <GithubActions
              connection={github}
              available={data.githubAvailable}
              onChanged={reload}
            />
          </ServiceCard>

          <ServiceCard
            name="WakaTime"
            detail="Daily coding time from your editor."
            status={wakatime?.status ?? null}
            account={wakatime?.accountName}
            alert={wakatime?.alert ?? null}
          >
            <WakatimeActions
              connection={wakatime}
              available={data.wakatimeAvailable}
              onChanged={reload}
            />
          </ServiceCard>
        </>
      )}
    </section>
  );
}

const STATUS_LABEL = {
  connected: "Connected",
  stale: "Needs reconnecting",
  disconnected: "Not connected",
} as const;

// One service: name and status pill on top, what it's for, the account, the
// stale alert, then its buttons.
function ServiceCard({
  name,
  detail,
  status,
  account,
  alert = null,
  children,
}: {
  name: string;
  detail: string;
  // undefined = loading, null = never connected.
  status: Connection["status"] | null | undefined;
  account?: string;
  alert?: string | null;
  children: ReactNode;
}) {
  const shown = status ?? "disconnected";
  return (
    <article className="service-card" aria-label={name}>
      <header className="service-card-header">
        <h3>{name}</h3>
        {status !== undefined && (
          <span className={`service-status is-${shown}`}>
            {STATUS_LABEL[shown]}
          </span>
        )}
      </header>
      <p className="service-detail">{detail}</p>
      {account && status !== "disconnected" && (
        <p className="service-account">{account}</p>
      )}
      {alert && (
        // role="alert": a broken connection is the main thing on this page.
        <p className="service-alert" role="alert">
          {alert}
        </p>
      )}
      <div className="service-actions">{children}</div>
    </article>
  );
}

function GithubActions({
  connection,
  available,
  onChanged,
}: {
  connection: Connection | null;
  available: boolean;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      await startGithub(); // leaves the page on success
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start GitHub.");
      setBusy(false);
    }
  }

  async function check() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await checkGithub();
      setMessage("Connection works.");
    } catch (err) {
      // 409 = the token is dead; the reload below shows the stale alert.
      setError(
        err instanceof Error ? err.message : "Couldn't check the connection.",
      );
    } finally {
      await onChanged().catch(() => {});
      setBusy(false);
    }
  }

  if (!available && !connection) {
    return (
      <p className="service-note">GitHub isn't set up on this server yet.</p>
    );
  }

  return (
    <>
      {available && connection?.status !== "connected" && (
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() => void connect()}
        >
          {connection?.status === "stale" ? "Reconnect" : "Connect GitHub"}
        </button>
      )}
      {connection?.status === "connected" && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void check()}
        >
          {busy ? "Checking…" : "Check connection"}
        </button>
      )}
      {connection?.status === "connected" && (
        <SyncButton
          provider="github"
          label="Sync commits"
          onChanged={onChanged}
        />
      )}
      {connection && (
        <DisconnectButton
          provider="github"
          name="GitHub"
          onChanged={onChanged}
        />
      )}
      {message && (
        <p className="service-note" role="status">
          {message}
        </p>
      )}
      {error && <ErrorMessage message={error} />}
    </>
  );
}

function WakatimeActions({
  connection,
  available,
  onChanged,
}: {
  connection: Connection | null;
  available: boolean;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const token = String(new FormData(form).get("token") ?? "").trim();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      // The server imports recent days before answering, so this can take
      // a few seconds.
      await connectWakatime(token);
      form.reset();
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't connect WakaTime.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!available && !connection) {
    return (
      <p className="service-note">WakaTime isn't set up on this server yet.</p>
    );
  }

  return (
    <>
      {available && connection?.status !== "connected" && (
        <form className="service-token-form" onSubmit={(e) => void connect(e)}>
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
          <button
            type="submit"
            className="button button-primary"
            disabled={busy}
          >
            {busy
              ? "Connecting…"
              : connection?.status === "stale"
                ? "Reconnect"
                : "Connect WakaTime"}
          </button>
        </form>
      )}
      {connection?.status === "connected" && (
        <SyncButton
          provider="wakatime"
          label="Sync coding time"
          onChanged={onChanged}
        />
      )}
      {connection && (
        <DisconnectButton
          provider="wakatime"
          name="WakaTime"
          onChanged={onChanged}
        />
      )}
      {error && <ErrorMessage message={error} />}
    </>
  );
}

// Pulls new activity right away. A dead token makes the server mark the
// connection stale, so we reload the list whether it worked or not.
function SyncButton({
  provider,
  label,
  onChanged,
}: {
  provider: Provider;
  label: string;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await sync(provider);
      setMessage("Up to date.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't sync.");
    } finally {
      await onChanged().catch(() => {});
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => void run()}
      >
        {busy ? "Syncing…" : label}
      </button>
      {message && (
        <p className="service-note" role="status">
          {message}
        </p>
      )}
      {error && <ErrorMessage message={error} />}
    </>
  );
}

// Disconnect asks once inline, because it deletes the saved token (the
// activity already collected stays).
function DisconnectButton({
  provider,
  name,
  onChanged,
}: {
  provider: Provider;
  name: string;
  onChanged: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await disconnect(provider);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't disconnect.");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        className="button button-secondary service-disconnect"
        onClick={() => setConfirming(true)}
      >
        Disconnect
      </button>
    );
  }
  return (
    <div className="service-confirm">
      <p>
        Disconnect {name}? New activity stops syncing. What's already saved
        stays.
      </p>
      <div className="service-confirm-buttons">
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => setConfirming(false)}
        >
          Cancel
        </button>
        <button
          type="button"
          className="button button-danger"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy ? "Disconnecting…" : "Disconnect"}
        </button>
      </div>
      {error && <ErrorMessage message={error} />}
    </div>
  );
}
