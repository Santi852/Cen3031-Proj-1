import type { DashboardRange } from "../leetcode/dashboardService";
import { apiFetch } from "../leetcode/apiClient";
import type { ProductivityDay } from "./productivity";

// GET /api/dashboard/productivity (Matias's 2-08, filled by Hussain's
// GitHub/WakaTime collectors). Days with nothing recorded are left out;
// fillDays() puts them back. Never counts toward LeetCode points.
export type Productivity = {
  days: ProductivityDay[];
  githubCommits: number;
  ideSeconds: number;
};

export function getProductivity(range: DashboardRange): Promise<Productivity> {
  return apiFetch(`/dashboard/productivity?range=${range}`);
}
