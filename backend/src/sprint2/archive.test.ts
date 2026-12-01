import { expect, it } from "vitest";
import { rerank, type Standing } from "./archive.js";

const row = (userId: string, rank: number, points: number): Standing => ({
  board: "global",
  userId,
  username: userId,
  points,
  rank,
});

it("re-ranks a filtered board and keeps ties sharing a rank", () => {
  const board = [
    row("a", 1, 9),
    row("b", 2, 5),
    row("c", 2, 5),
    row("d", 4, 0),
  ];
  expect(
    rerank(board, new Set(["b", "c", "d"])).map((r) => [r.userId, r.rank]),
  ).toEqual([
    ["b", 1],
    ["c", 1],
    ["d", 3],
  ]);
  expect(rerank(board, new Set(["a", "d"])).map((r) => r.rank)).toEqual([1, 2]);
  expect(rerank(board, new Set(["zz"]))).toEqual([]);
});
