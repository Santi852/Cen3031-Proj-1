import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { dateKey } from "../src/activity/activity.ts";

async function signUp(page: Page) {
  await page.goto("/signup");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`${randomUUID()}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill("ReleaseTest123!");
  await page
    .getByLabel("Confirm password", { exact: true })
    .fill("ReleaseTest123!");
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page).toHaveURL("/");
}

test("a labeled demo solve unlocks the discussion and earns weekly points", async ({
  page,
}) => {
  test.skip(!process.env.E2E_DATABASE_URL, "Requires the demo test database");
  await signUp(page);
  await expect(
    page.getByText("Demo data: LeetCode results are simulated."),
  ).toBeVisible();
  const health = await page.request.get("/api/health");
  expect(health.headers()["x-data-source"]).toBe("demo");

  const username = `demo-${randomUUID()}`;
  await page.goto("/link-account");
  await page.getByLabel("LeetCode username").fill(username);
  await page.getByRole("button", { name: "Link account" }).click();
  await expect(
    page.getByRole("heading", { name: "Account linked" }),
  ).toBeVisible();
  const discussion = page.waitForResponse((response) =>
    response.url().endsWith("/api/problems/two-sum/discussion"),
  );
  await page.goto("/problem/two-sum");
  const locked = await discussion;
  expect(locked.ok()).toBe(true);
  expect(locked.headers()["x-data-source"]).toBe("demo");
  expect(await locked.json()).toMatchObject({ unlocked: false });
  await expect(
    page.getByRole("heading", { name: "Discussion locked" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "I just solved it" }).click();
  await expect(page.getByRole("heading", { name: "Solutions" })).toBeVisible();

  await page.getByRole("link", { name: "Social", exact: true }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: username }).getByText("9 pts"),
  ).toBeVisible();
});

test("the Profile timezone survives a reload", async ({ page }) => {
  await signUp(page);
  await page.goto("/profile");
  await page.getByLabel("Time zone").selectOption("Pacific/Honolulu");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/settings/timezone") &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: "Save time zone" }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByText("Time zone saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Time zone")).toHaveValue("Pacific/Honolulu");
});

test("dashboard data recovers after a failed request", async ({ page }) => {
  await page.route("**/api/dashboard?*", (route) => route.abort());
  await signUp(page);
  await expect(page.getByRole("alert")).toBeVisible();
  await page.unroute("**/api/dashboard?*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByText("Connect LeetCode to see your stats"),
  ).toBeVisible();
});

test("activity buckets the same instant into different local dates", () => {
  const instant = new Date("2026-11-01T01:30:00Z");
  expect(dateKey(instant, "UTC")).toBe("2026-11-01");
  expect(dateKey(instant, "America/New_York")).toBe("2026-10-31");
});
