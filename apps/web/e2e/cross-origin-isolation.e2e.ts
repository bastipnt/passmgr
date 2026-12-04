import { expect, test } from "@playwright/test";
import { randomPassword } from "./helpers/auth";
import {
  createLocalVault,
  createLogin,
  expectInApp,
  expectLogin,
  lockFromSidebar,
  reloadAndUnlock,
} from "./helpers/vault";

/**
 * sqlocal keeps a database on disk (OPFS) only on a cross-origin-isolated page; elsewhere it runs in
 * memory and a local vault is gone on reload. Also runs in WebKit (playwright.config.ts), which has
 * no COEP credentialless.
 */
test.describe("cross-origin isolation", () => {
  test("the page is cross-origin isolated", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate("crossOriginIsolated")).toBe(true);
  });

  test("a local vault survives a lock and a reload", async ({ page }) => {
    const persistenceWarnings: string[] = [];
    page.on("console", (msg) => {
      if (/Persistence failed/i.test(msg.text())) persistenceWarnings.push(msg.text());
    });
    const password = randomPassword();

    await createLocalVault(page, "Laptop", password);
    const recordId = await createLogin(page, { title: "Mail", username: "first-user" });

    await lockFromSidebar(page);
    await page.locator('input[name="password"]').fill(password);
    await page.locator('form button[type="submit"]').click();
    await expectInApp(page);
    await expectLogin(page, recordId, { title: "Mail", username: "first-user" });

    await reloadAndUnlock(page, password);
    await expectLogin(page, recordId, { title: "Mail", username: "first-user" });
    expect(persistenceWarnings).toEqual([]);
  });
});
