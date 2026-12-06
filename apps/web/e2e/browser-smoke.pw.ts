import { expect, test, type Page } from "@playwright/test";

async function assertPageRendered(page: Page) {
  const root = page.locator("#root");
  await expect(root).toBeVisible();
  await expect
    .poll(async () => ((await root.innerText()) ?? "").trim().length)
    .toBeGreaterThan(0);
}

async function signIn(
  page: Page,
  username: string,
  password: string,
  expectedUrl: RegExp
) {
  await page.context().clearCookies();
  await page.goto("/login");
  await assertPageRendered(page);
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator("form button").first().click();
  await expect(page).toHaveURL(expectedUrl);
  await assertPageRendered(page);
}

test("Browser smoke: core routes render without blank screens or errors", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failedResponses.push(
        `${response.status()} ${response.request().method()} ${response.url()}`
      );
    }
  });

  try {
    // 1. /login
    await page.goto("/login");
    await expect(page).toHaveURL(/\/login$/);
    await assertPageRendered(page);

    // 2. /ops
    await signIn(page, "admin", "dsunit2026", /\/ops/);
    await page.goto("/ops");
    await expect(page).toHaveURL(/\/ops/);
    await assertPageRendered(page);

    // 3. /partner
    await signIn(page, "partner_mz", "123456", /\/partner$/);
    await page.goto("/partner");
    await expect(page).toHaveURL(/\/partner$/);
    await assertPageRendered(page);

    // 4. /lab
    await signIn(page, "vendor_demo", "vendor2026", /\/lab$/);
    await page.goto("/lab");
    await expect(page).toHaveURL(/\/lab$/);
    await assertPageRendered(page);
  } finally {
    await page.waitForTimeout(300);
    expect(consoleErrors, "browser console.error messages").toEqual([]);
    expect(pageErrors, "uncaught page errors").toEqual([]);
    expect(failedResponses, "HTTP responses with status >= 400").toEqual([]);
  }
});
