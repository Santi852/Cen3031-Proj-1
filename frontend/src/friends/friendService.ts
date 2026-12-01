import type { User } from "../auth/authService";
import type { Badge } from "../badge/badge";
import type { Leaderboard } from "../leetcode/leaderboardService";
import { apiFetch as requestApi } from "../leetcode/apiClient";
export type Friend = {
  userId: string;
  username: string;
  badge?: Badge;
  weeklyPoints: number;
  dayStreak: number;
};
export class FriendError extends Error {}
function apiFetch<T>(...args: Parameters<typeof requestApi>): Promise<T> {
  return requestApi<T>(...args).catch((error: unknown) => {
    throw new FriendError(
      error instanceof Error ? error.message : "Request failed. Try again.",
    );
  });
}
function signedIn(user: User) {
  if (!user.id) throw new FriendError("Sign in to manage friends.");
}
export function getFollowing(me: User): Promise<Friend[]> {
  signedIn(me);
  return apiFetch("/friends");
}
export function getFollowers(me: User): Promise<Friend[]> {
  signedIn(me);
  return apiFetch("/friends/followers");
}
export function follow(me: User, username: string): Promise<Friend> {
  signedIn(me);
  return apiFetch("/friends", { method: "POST", body: { username } });
}
export function unfollow(me: User, userId: string): Promise<void> {
  signedIn(me);
  return apiFetch(`/friends/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}
export function getFriendsBoard(me: User): Promise<Leaderboard> {
  signedIn(me);
  return apiFetch("/leaderboard?period=week&scope=friends");
}
