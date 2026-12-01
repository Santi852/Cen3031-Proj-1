import type { User } from "../auth/authService";
import type { LeaderboardEntry } from "../leetcode/leaderboardService";
import { apiFetch as requestApi } from "../leetcode/apiClient";
export type LeagueEntry = LeaderboardEntry;
export type LeagueSummary = {
  id: string;
  name: string;
  memberCount: number;
  isCreator: boolean;
  yourRank: number;
};
export type League = {
  id: string;
  name: string;
  joinCode: string;
  isCreator: boolean;
  members: LeagueEntry[];
};
export class LeagueError extends Error {}
function apiFetch<T>(...args: Parameters<typeof requestApi>): Promise<T> {
  return requestApi<T>(...args).catch((error: unknown) => {
    throw new LeagueError(
      error instanceof Error ? error.message : "Request failed. Try again.",
    );
  });
}
export const NAME_MAX = 40;
function signedIn(user: User) {
  if (!user.id) throw new LeagueError("Sign in to manage leagues.");
}
const path = (id: string) => `/groups/${encodeURIComponent(id)}`;
export function getMyLeagues(user: User): Promise<LeagueSummary[]> {
  signedIn(user);
  return apiFetch("/groups");
}
export function getLeague(user: User, id: string): Promise<League> {
  signedIn(user);
  return apiFetch(path(id));
}
export function validateName(name: string): string | null {
  if (!name.trim()) return "Give your league a name.";
  if (name.trim().length > NAME_MAX)
    return `Keep it under ${NAME_MAX} characters.`;
  return null;
}
export function createLeague(user: User, name: string): Promise<League> {
  signedIn(user);
  return apiFetch("/groups", { method: "POST", body: { name } });
}
export function normalizeCode(code: string) {
  return code.replace(/\s/g, "").toUpperCase();
}
export function joinLeague(user: User, code: string): Promise<League> {
  signedIn(user);
  return apiFetch("/groups/join", {
    method: "POST",
    body: { code: normalizeCode(code) },
  });
}
export function leaveLeague(user: User, id: string): Promise<void> {
  signedIn(user);
  return apiFetch(`${path(id)}/leave`, { method: "POST" });
}
export async function regenerateCode(user: User, id: string): Promise<string> {
  signedIn(user);
  return (
    await apiFetch<{ joinCode: string }>(`${path(id)}/code`, { method: "POST" })
  ).joinCode;
}
