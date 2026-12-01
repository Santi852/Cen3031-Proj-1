import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type Browser,
  type APIRequestContext,
} from "@playwright/test";
async function account(request: APIRequestContext) {
  const response = await request.post("/api/auth/signup", {
    data: {
      email: `sprint2-${randomUUID()}@example.com`,
      password: "Sprint2TestOnly123!",
    },
  });
  expect(response.status()).toBe(201);
  return response.json();
}
async function signedIn(
  browser: Browser,
  session: {
    user: { id: string; email: string };
    accessToken: string;
    expiresIn: number;
  },
) {
  const context = await browser.newContext({
    baseURL: "http://localhost:5173",
  });
  await context.addInitScript(
    (value) =>
      localStorage.setItem("stacksprint.session", JSON.stringify(value)),
    { ...session, expiresAt: Date.now() + session.expiresIn * 1000 },
  );
  return { context, page: await context.newPage() };
}
test("weekly goal persists in a fresh browser and remains isolated to its owner", async ({
  browser,
  request,
}) => {
  const owner = await account(request),
    other = await account(request);
  const first = await signedIn(browser, owner);
  await first.page.goto("/profile");
  await first.page
    .getByRole("button", { name: "Set goal", exact: true })
    .click();
  await first.page.getByLabel("Problems per week").fill("7");
  await first.page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    first.page.getByText("7 problems a week", { exact: true }),
  ).toBeVisible();
  await first.context.close();
  const fresh = await signedIn(browser, owner);
  await fresh.page.goto("/profile");
  await expect(
    fresh.page.getByText("7 problems a week", { exact: true }),
  ).toBeVisible();
  const separate = await signedIn(browser, other);
  await separate.page.goto("/profile");
  await expect(
    separate.page.getByText("No goal yet", { exact: true }),
  ).toBeVisible();
  await fresh.context.close();
  await separate.context.close();
});
test("a league created through the API is visible to members on a different browser", async ({
  browser,
  request,
}) => {
  const owner = await account(request),
    other = await account(request);
  const headers = { Authorization: `Bearer ${owner.accessToken}` };
  const created = await request.post("/api/groups", {
    headers,
    data: { name: "Sprint 2 integration" },
  });
  expect(created.status()).toBe(201);
  const group = await created.json();
  const second = await signedIn(browser, other);
  await second.page.goto(`/social/leagues/${group.id}`);
  const joined = await request.post("/api/groups/join", {
    headers: { Authorization: `Bearer ${other.accessToken}` },
    data: { code: group.joinCode },
  });
  expect(joined.status()).toBe(200);
  // Use the route declared by the current application, then a fresh request.
  await second.page.goto(`/social/leagues/${group.id}`);
  await expect(
    second.page.getByRole("heading", {
      name: "Sprint 2 integration",
      exact: true,
    }),
  ).toBeVisible();
  await second.page.reload();
  await expect(
    second.page.getByRole("heading", {
      name: "Sprint 2 integration",
      exact: true,
    }),
  ).toBeVisible();
  await second.context.close();
});
