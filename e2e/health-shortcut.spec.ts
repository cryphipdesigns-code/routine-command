import { expect, test } from "@playwright/test";

test.use({ timezoneId: "America/Los_Angeles" });

test("imports recent Shortcut readings from Today with one action and skips duplicates", async ({ page }) => {
  const transfer = JSON.stringify({
    format: "routine-command-health-transfer", version: 1,
    samples: [{
      type: "HKQuantityTypeIdentifierHeartRate", sourceName: "Fixture Watch",
      startDate: "2026-12-12T08:45:00-08:00", endDate: "2026-12-12T08:45:00-08:00", value: "73", unit: "count/min",
    }],
  });
  await page.clock.setFixedTime(new Date("2026-12-12T17:00:00Z"));
  await page.addInitScript(payload => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: async () => sessionStorage.getItem("test-clipboard") ?? payload,
    } });
  }, transfer);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Apple Health" }).click();
  const health = page.locator(".health-settings");
  await health.getByRole("button", { name: "Enable iPhone Shortcut", exact: true }).click();
  await expect(health.getByRole("link", { name: "Run iPhone Shortcut" })).toHaveAttribute("href", /shortcuts:\/\/run-shortcut/);
  await page.locator('[data-view="today"]:visible').first().click();
  const sync = page.getByRole("button", { name: "Sync Apple Health" });
  await sync.click();
  await expect(sync).toContainText("Synced 9:00 AM");
  await expect(page.locator(".heart-reading")).toContainText("73 bpm");
  await expect(page.locator(".heart-reading")).toContainText("Fixture Watch");
  await sync.click();
  await expect(page.getByText("Health is up to date.", { exact: true })).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("test-clipboard", "Unrelated clipboard text"));
  await sync.click();
  await expect(page.getByText("The clipboard doesn’t contain a Routine Command Health transfer.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(sync).toBeVisible();
  await expect(page.locator(".heart-reading")).toContainText("73 bpm");
});
