import type { WeeklyGoal } from "./goal";
import { apiFetch } from "../leetcode/apiClient";
export class GoalError extends Error {}
export async function getGoal(userId: string): Promise<WeeklyGoal | null> {
  if (!userId) throw new GoalError("Sign in to view your goal.");
  return (await apiFetch<WeeklyGoal | undefined>("/me/goal")) ?? null;
}
export async function saveGoal(
  userId: string,
  goal: WeeklyGoal,
): Promise<WeeklyGoal> {
  if (!userId) throw new GoalError("Sign in to save your goal.");
  return apiFetch("/me/goal", { method: "PUT", body: goal });
}
export async function clearGoal(userId: string): Promise<void> {
  if (!userId) throw new GoalError("Sign in to change your goal.");
  return apiFetch("/me/goal", { method: "DELETE" });
}
