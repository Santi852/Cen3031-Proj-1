import type { Pool } from "pg";
import type { LeetCodeConnector, Solve } from "./leetcode.js";

const problems: Pick<Solve, "slug" | "title" | "difficulty">[] = [
  { slug: "two-sum", title: "Two Sum", difficulty: "easy" },
  { slug: "add-two-numbers", title: "Add Two Numbers", difficulty: "medium" },
  {
    slug: "median-of-two-sorted-arrays",
    title: "Median of Two Sorted Arrays",
    difficulty: "hard",
  },
];

export async function seedDemoProblems(database: Pick<Pool, "query">) {
  for (const { slug, title, difficulty } of problems) {
    await database.query(
      "INSERT INTO problems(slug,title,difficulty) VALUES($1,$2,$3) ON CONFLICT(slug) DO NOTHING",
      [slug, title, difficulty],
    );
  }
}

export function createDemoConnector(): LeetCodeConnector {
  return {
    async profile(username) {
      return { username, counts: { easy: 1, medium: 1, hard: 1 } };
    },
    async recent(username, now = new Date()) {
      const solvedAt = now.toISOString();
      return problems.map((problem) => ({
        ...problem,
        solvedAt,
        submissionId: `demo:${username}:${problem.slug}`,
      }));
    },
  };
}
