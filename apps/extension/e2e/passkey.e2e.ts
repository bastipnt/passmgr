import { expect, extensionFrame, test, waitUntilClickable } from "./helpers/extension.ts";
import { SITE as site } from "./helpers/paths.ts";

test("creates a passkey from the in-page prompt and keeps it in the vault", async ({ page }) => {
  await page.goto(`${site.origin}/passkey`);
  await page.getByRole("button", { name: "Create passkey" }).click();
  const prompt = extensionFrame(page);
  await expect(
    prompt.getByText("Save a passkey for localhost as Alice (alice) in Lutrel?"),
  ).toBeVisible({ timeout: 15_000 });
  const save = prompt.getByRole("button", { name: "Save passkey" });
  await waitUntilClickable(save);
  await save.click();
  const result = page.locator("#result");
  await expect(result).toHaveText(/^created \S+ -7$/, { timeout: 15_000 });
  const id = (await result.textContent())?.split(" ")[1] ?? "";

  // The vault holds the new record: a request that excludes its credential hears so.
  await page.goto(`${site.origin}/passkey?exclude=${id}`);
  await page.getByRole("button", { name: "Create passkey" }).click();
  await expect(
    extensionFrame(page).getByText("Lutrel already holds a passkey for localhost"),
  ).toBeVisible({ timeout: 15_000 });
  await extensionFrame(page).getByRole("button", { name: "Close" }).click();
  await expect(result).toHaveText("error InvalidStateError");
});
