import { apiFetch } from "../leetcode/apiClient";

// Talks to Matias's connections API (2-02, 2-03, 2-06; docs/SPRINT2_BACKEND.md).
// Tokens never reach the browser: we only see a status per service.
export type Provider = "github" | "wakatime";

// "stale" = the token expired or was revoked. Saved activity is kept, but
// nothing new syncs until the user reconnects (2-06).
export type ConnectionStatus = "connected" | "stale" | "disconnected";

export type Connection = {
  provider: Provider;
  accountName: string;
  status: ConnectionStatus;
  lastCheckedAt: string | null;
  alert: string | null;
};

export type Connections = {
  // false when the server has no GitHub OAuth app configured (local dev).
  githubAvailable: boolean;
  // false when the server can't store tokens (no encryption key).
  wakatimeAvailable: boolean;
  connections: Connection[];
};

export function getConnections(): Promise<Connections> {
  return apiFetch("/connections");
}

// Sends the browser to GitHub. GitHub sends it back to the API, which
// redirects to /profile/connections?github=connected.
export async function startGithub(): Promise<void> {
  const { url } = await apiFetch<{ url: string }>("/connections/github/start", {
    method: "POST",
  });
  window.location.assign(url);
}

// Asks GitHub if the token still works. A dead token answers 409 and the
// server marks it stale, so the caller just reloads the list either way.
export function checkGithub(): Promise<unknown> {
  return apiFetch("/connections/github/check", { method: "POST" });
}

// WakaTime has no OAuth screen here: the user pastes a personal OAuth token.
// The server checks it with WakaTime and imports recent days before saving,
// so a bad token answers 400 invalid_token (2-05).
export function connectWakatime(token: string): Promise<unknown> {
  return apiFetch("/connections/wakatime", {
    method: "PUT",
    body: { token },
  });
}

// Pulls new activity now instead of waiting for the 6-hour job (2-10).
export function sync(provider: Provider): Promise<unknown> {
  return apiFetch(`/connections/${provider}/sync`, { method: "POST" });
}

export function disconnect(provider: Provider): Promise<unknown> {
  return apiFetch(`/connections/${provider}`, { method: "DELETE" });
}

// The one connection for a provider, or null if it was never connected or
// was disconnected (the API keeps a "disconnected" row).
export function find(
  data: Connections | null,
  provider: Provider,
): Connection | null {
  const c = data?.connections.find((x) => x.provider === provider);
  return c && c.status !== "disconnected" ? c : null;
}
