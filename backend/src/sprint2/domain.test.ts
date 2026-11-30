import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  activity,
  dateKey,
  parseGoal,
  parseBadge,
  timeZone,
} from "./domain.js";
import { createSecretBox } from "./secrets.js";
import { readConnectionConfig } from "./connections.js";
describe("Sprint 2 validation and time rules", () => {
  it("validates optional targets and their combined total", () => {
    expect(parseGoal({ total: 5, medium: 2, hard: 0 })).toEqual({
      total: 5,
      easy: null,
      medium: 2,
      hard: null,
    });
    for (const value of [
      null,
      [],
      { total: 0 },
      { total: 101 },
      { total: 2.5 },
      { total: "5" },
      { total: 5, easy: 4, hard: 2 },
      { total: 5, easy: -1 },
    ])
      expect(() => parseGoal(value)).toThrow();
  });
  it("accepts only the frontend badge allowlist", () => {
    expect(
      parseBadge({ pattern: "stripes", primary: "navy", secondary: "gold" })
        .pattern,
    ).toBe("stripes");
    for (const value of [
      { pattern: "__proto__", primary: "navy", secondary: "gold" },
      { pattern: ["solid"], primary: "navy", secondary: "gold" },
      { pattern: "solid", primary: "constructor", secondary: "red" },
      { pattern: "solid", primary: "#000", secondary: "red" },
    ])
      expect(() => parseBadge(value)).toThrow();
  });
  it("handles timezone boundaries and both sides of daylight saving", () => {
    expect(dateKey(new Date("2026-11-02T02:00:00Z"), "America/New_York")).toBe(
      "2026-11-01",
    );
    expect(dateKey(new Date("2026-11-01T05:30:00Z"), "America/New_York")).toBe(
      "2026-11-01",
    );
    expect(dateKey(new Date("2026-11-01T06:30:00Z"), "America/New_York")).toBe(
      "2026-11-01",
    );
    expect(() => timeZone("not/a-timezone")).toThrow();
  });
  it("returns all seven trailing days and gives today/current week a grace period", () => {
    const counts = new Map([
      ["2026-11-15", 1],
      ["2026-11-22", 2],
      ["2026-11-27", 1],
      ["2026-11-28", 2],
    ]);
    const result = activity(counts, "2026-11-29", "2026-11-15");
    expect(result.days).toHaveLength(7);
    expect(result.days[0]).toEqual({ date: "2026-11-23", count: 0 });
    expect(result.days[6]!.count).toBe(0);
    expect(result.dailyStreak).toBe(2);
    expect(result.weeklyStreak).toBe(3);
    expect(activity(counts, "2026-11-30", "2026-11-15").dailyStreak).toBe(0);
    expect(activity(counts, "2026-11-30", "2026-11-15").weeklyStreak).toBe(3);
    expect(activity(new Map(), "2026-11-29", null)).toMatchObject({
      dailyStreak: 0,
      weeklyStreak: 0,
      trackedSince: null,
      historyComplete: false,
    });
  });
});
describe("encrypted connection secrets", () => {
  it("uses fresh nonces and authenticates ciphertext and account context", () => {
    const box = createSecretBox(randomBytes(32).toString("base64"));
    const first = box.seal("private-token", "user:github"),
      second = box.seal("private-token", "user:github");
    expect(first).not.toBe(second);
    expect(first).not.toContain("private-token");
    expect(box.open(first, "user:github")).toBe("private-token");
    expect(() => box.open(first, "other:github")).toThrow();
    const parts = first.split(".");
    const bytes = Buffer.from(parts[3]!, "base64");
    bytes[0] = bytes[0]! ^ 1;
    parts[3] = bytes.toString("base64");
    expect(() => box.open(parts.join("."), "user:github")).toThrow();
    expect(() => createSecretBox("short")).toThrow();
  });
  it("keeps optional integration disabled until configured and rejects partial/insecure settings", () => {
    expect(readConnectionConfig({})).toEqual({});
    expect(() => readConnectionConfig({ GITHUB_CLIENT_ID: "x" })).toThrow();
    const config = {
      CONNECTION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test-secret",
      GITHUB_REDIRECT_URI:
        "https://app.example.com/api/connections/github/callback",
    };
    expect(readConnectionConfig(config).github?.clientId).toBe("test");
    expect(() =>
      readConnectionConfig({
        ...config,
        GITHUB_REDIRECT_URI:
          "http://example.com/api/connections/github/callback",
      }),
    ).toThrow();
  });
});
