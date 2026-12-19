import { expect, test, type Page } from "@playwright/test";

test.use({ timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });

async function addAvoid(page: Page) {
  await page.locator('[data-view="habits"]:visible').first().click();
  await page.getByRole("button", { name: "Add habit", exact: true }).click();
  await page.getByLabel("Name").fill("No alcohol");
  await page.getByRole("radio", { name: /Avoid/ }).check();
  await page.locator("#habitForm").getByRole("button", { name: "Add habit", exact: true }).click();
  await page.locator('[data-view="today"]:visible').first().click();
}

async function completeBuild(page: Page) {
  const open = page.locator('[data-habit-group="build"] .completion-button[aria-pressed="false"]');
  while (await open.count()) await open.first().click();
}

test("counts only Build actions in the badge and gives an acknowledged, persistent day finish", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-20T19:00:00Z") });
  await page.addInitScript(() => {
    const badge = { count: -1 };
    Object.defineProperty(window, "routineTestBadge", { value: badge });
    Object.defineProperty(navigator, "setAppBadge", { value: async (count: number) => { badge.count = count; } });
    Object.defineProperty(navigator, "clearAppBadge", { value: async () => { badge.count = 0; } });
    Object.defineProperty(window, "Notification", { value: { permission: "granted" } });
  });
  const badgeCount = () => page.evaluate(() => (window as unknown as { routineTestBadge: { count: number } }).routineTestBadge.count);
  await page.goto("/");
  const buildCount = await page.locator('[data-habit-group="build"] .completion-button').count();
  await addAvoid(page);
  await page.locator('[data-view="settings"]:visible').first().click();
  await page.getByRole("button", { name: "Enable", exact: true }).click();
  await expect.poll(badgeCount).toBe(buildCount);
  await page.locator('[data-view="today"]:visible').first().click();
  await completeBuild(page);
  await expect.poll(badgeCount).toBe(0);
  await expect(page.locator("#dayProgressTitle")).toHaveText(`${buildCount} of ${buildCount} habits done`);
  const avoids = page.locator('[data-today-disclosure="avoids"] > summary');
  await expect(avoids).toContainText("1 to confirm");
  const dialog = page.getByRole("dialog", { name: "Day recap", exact: true });
  await expect(dialog).toHaveCount(0);
  await avoids.click();
  await page.getByRole("button", { name: "Held: No alcohol", exact: true }).click();
  await expect(page.locator("#dayProgressTitle")).toHaveText("Day complete");
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "View recap", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Habits done");
  await expect(dialog).toContainText("Avoids held");
  const bounds = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
  await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await expect(page.locator(".app-main")).toHaveAttribute("inert", "");
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Done", exact: true })).toBeFocused();
  await page.clock.fastForward(10_000);
  await expect(dialog).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".app-main")).not.toHaveAttribute("inert");
  await expect(page.locator(".today-progress")).toHaveClass(/is-secured/);
  await expect(page.locator("#dayProgressTitle")).toBeFocused();
  await page.reload();
  await expect(page.locator(".today-progress")).toHaveClass(/is-secured/);
  await expect(dialog).toHaveCount(0);
  await expect.poll(badgeCount).toBe(0);
  await page.getByRole("button", { name: "View recap", exact: true }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await avoids.click();
  await page.getByRole("button", { name: "Undo held: No alcohol", exact: true }).click();
  await expect(page.locator(".today-progress")).not.toHaveClass(/is-secured/);
  await expect(page.locator("#dayProgressTitle")).toHaveText(`${buildCount} of ${buildCount} habits done`);
  await expect.poll(badgeCount).toBe(0);
  await page.getByRole("button", { name: "Slipped: No alcohol", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(avoids).toContainText("1 missed");
});

test("handles a final quantitative action without losing the finish during input blur", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-20T19:00:00Z"));
  await page.goto("/");
  await page.locator('[data-view="habits"]:visible').first().click();
  await page.getByRole("button", { name: "Add habit", exact: true }).click();
  await page.getByLabel("Name").fill("Movement minutes");
  await page.getByRole("radio", { name: /Number/ }).check();
  await page.getByLabel("Minimum / target", { exact: true }).fill("15");
  await page.locator("#habitForm").getByRole("button", { name: "Add habit", exact: true }).click();
  await page.locator('[data-view="today"]:visible').first().click();
  await completeBuild(page);
  await page.getByLabel("Movement minutes value", { exact: true }).fill("15");
  await page.getByLabel("Movement minutes value", { exact: true }).dispatchEvent("change");
  const dialog = page.getByRole("dialog", { name: "Day recap", exact: true });
  await expect(page.locator(".today-progress")).toHaveClass(/is-secured/);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Movement minutes value", { exact: true })).toHaveValue("15");
  await page.reload();
  await expect(page.locator(".today-progress")).toHaveClass(/is-secured/);
});

test("fits the day receipt on a small phone and rolls into a fresh day without replaying it", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-21T06:59:30Z") });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await completeBuild(page);
  await page.getByRole("button", { name: "View recap", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Day recap", exact: true });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(320);
  expect(box!.y + box!.height).toBeLessThanOrEqual(568);
  await page.clock.fastForward(40_000);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Day options, Wednesday, October 21", { exact: true })).toBeVisible();
  await expect(page.locator(".today-progress")).not.toHaveClass(/is-secured/);
  await expect(page.locator(".app-main")).not.toHaveAttribute("inert");
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(page.locator(".today-progress")).toHaveClass(/is-secured/);
});
