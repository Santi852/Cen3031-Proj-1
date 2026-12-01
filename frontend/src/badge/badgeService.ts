import type { Badge } from "./badge";
import { apiFetch as requestApi } from "../leetcode/apiClient";
export class BadgeError extends Error {}
function apiFetch<T>(...args: Parameters<typeof requestApi>): Promise<T> {
  return requestApi<T>(...args).catch((error: unknown) => {
    throw new BadgeError(
      error instanceof Error ? error.message : "Request failed. Try again.",
    );
  });
}
export async function getBadge(userId: string): Promise<Badge> {
  if (!userId) throw new BadgeError("Sign in to view your badge.");
  return apiFetch("/me/badge");
}
export async function saveBadge(userId: string, badge: Badge): Promise<Badge> {
  if (!userId) throw new BadgeError("Sign in to save your badge.");
  return apiFetch("/me/badge", { method: "PUT", body: badge });
}
