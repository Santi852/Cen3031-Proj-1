import { apiFetch } from "../leetcode/apiClient";
import { type ActivityDay, type DateKey, type RankedStreak } from "./activity";
export type ActivityData = {
  today: DateKey;
  days: ActivityDay[];
  dailyStreak: number;
  weeklyStreak: number;
  trackedSince: DateKey | null;
  historyComplete: false;
};
export async function getActivity(): Promise<ActivityData> {
  const response = await apiFetch<ActivityData & { weekDays: ActivityDay[] }>(
    "/dashboard/activity",
  );
  // API days are the trailing seven days (#92); this UI uses Monday–Sunday.
  return { ...response, days: response.weekDays };
}
export type StreakBoard = {
  top: RankedStreak[];
  you: RankedStreak;
  followingCount: number;
};
export function getFriendStreaks(): Promise<StreakBoard> {
  return apiFetch("/friends/streaks");
}
