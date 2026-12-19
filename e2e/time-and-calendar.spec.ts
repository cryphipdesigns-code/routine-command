import { expect, test } from "@playwright/test";
import { openTodayHealth } from "./health-panel";

test.use({ timezoneId: "America/Los_Angeles" });

test("evaluates bedtime targets across midnight in live edits, reloads, and weekly review", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-07T19:00:00Z"));
  await page.goto("/");
  const progressBefore = await page.locator("#dayProgressTitle strong").textContent();
  await page.locator('[data-view="settings"]:visible').first().click();
  await page.getByLabel("Bed by", { exact: true }).fill("21:00");
  await expect(page.locator(".signal-target-settings")).toContainText("Bedtime targets cross midnight");
  await page.locator('[data-view="today"]:visible').first().click();
  await openTodayHealth(page);
  const bed = page.getByLabel("Bedtime", { exact: true });
  const status = page.locator('.signal-entry-card [data-checkin-time="bedTime"]').locator("..").locator(".signal-reading-status");
  await bed.focus();
  const original = await bed.elementHandle();
  for (const [value, label] of [["21:00", "In range"], ["00:00", "Outside target"], ["01:00", "Outside target"]]) {
    await bed.fill(value!);
    await bed.dispatchEvent("change");
    await expect(status).toHaveText(label!);
    expect(await original!.evaluate(input => input.isConnected && document.activeElement === input)).toBe(true);
  }
  await page.reload();
  await openTodayHealth(page);
  await expect(bed).toHaveValue("01:00");
  await expect(status).toHaveText("Outside target");
  await expect(page.locator("#dayProgressTitle strong")).toHaveText(progressBefore ?? "");
  await page.locator('[data-view="review"]:visible').first().click();
  const summary = page.locator(".signal-summary-item", { hasText: "Bedtime" });
  await expect(summary).toContainText("0/1 in range");

  // A target itself after midnight is valid; the previous evening is earlier.
  await page.locator('[data-view="settings"]:visible').first().click();
  await page.getByLabel("Bed by", { exact: true }).fill("01:30");
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(status).toHaveText("In range");
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await bed.fill("23:30");
  await expect(status).toHaveText("In range");
  await page.locator('[data-view="review"]:visible').first().click();
  await expect(summary).toContainText("2/2 in range");
  await expect(summary.locator("strong")).toHaveText("12:15 AM");

  await page.locator('[data-view="settings"]:visible').first().click();
  await page.getByLabel("Bed by", { exact: true }).fill("00:30");
  await page.locator('[data-view="review"]:visible').first().click();
  await expect(summary).toContainText("1/2 in range");
  await page.reload();
  await expect(summary).toContainText("1/2 in range");
});

test("keeps time inputs connected and focused across incremental picker changes", async ({ page }) => {
  await page.goto("/");
  await openTodayHealth(page);
  const wake = page.getByLabel("Wake time", { exact: true });
  await wake.focus();
  const original = await wake.elementHandle();
  for (const value of ["06:00", "06:15", "06:45"]) {
    await wake.fill(value);
    await wake.dispatchEvent("change");
    expect(await original!.evaluate((input) => input.isConnected && document.activeElement === input)).toBe(true);
    await expect(wake.locator("..").locator(".signal-reading-status")).toHaveText("Recorded");
  }
  await page.getByLabel("Bedtime", { exact: true }).fill("22:45");
  // Leaving the input by tapping navigation must not swallow that tap.
  await page.locator('[data-view="settings"]:visible').first().click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  for (const label of ["Wake by", "Bed by", "Evening reminder time", "Quiet hours start"]) {
    const input = page.getByLabel(label, { exact: true });
    await input.focus();
    const element = await input.elementHandle();
    for (const value of ["07:00", "07:30"]) {
      await input.fill(value);
      await input.dispatchEvent("change");
      expect(await element!.evaluate((node) => node.isConnected && document.activeElement === node)).toBe(true);
    }
  }
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("06:45");
  await page.reload();
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("06:45");
  await expect(page.getByLabel("Bedtime", { exact: true })).toHaveValue("22:45");
});

test("clears recorded times and targets and restores notification defaults", async ({ page }) => {
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByLabel("Wake time", { exact: true }).fill("06:30");
  await page.getByLabel("Bedtime", { exact: true }).fill("22:45");
  await page.getByRole("button", { name: "Clear Wake time", exact: true }).click();
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Clear Bedtime", exact: true }).click();
  await page.locator('[data-view="settings"]:visible').first().click();
  await page.getByLabel("Wake by", { exact: true }).fill("07:00");
  await page.getByLabel("Bed by", { exact: true }).fill("23:00");
  await page.getByRole("button", { name: "Clear Wake by", exact: true }).click();
  await page.getByRole("button", { name: "Clear Bed by", exact: true }).click();
  await page.getByLabel("Evening reminder time", { exact: true }).fill("19:45");
  await page.getByRole("button", { name: "Reset Evening reminder time", exact: true }).click();
  await expect(page.getByLabel("Evening reminder time", { exact: true })).toHaveValue("20:30");
  await page.reload();
  await expect(page.getByLabel("Wake by", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Bed by", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Evening reminder time", { exact: true })).toHaveValue("20:30");
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Bedtime", { exact: true })).toHaveValue("");
});

test("saves native time-reset input events even without a change event", async ({ page }) => {
  await page.goto("/");
  await openTodayHealth(page);
  const wake = page.getByLabel("Wake time", { exact: true });
  await wake.fill("06:30");
  await wake.evaluate((input: HTMLInputElement) => {
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.reload();
  await expect(wake).toHaveValue("");
});

test("finishes a time edit when an action button does not take focus", async ({ page }) => {
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByLabel("Wake time", { exact: true }).fill("06:30");
  const complete = page.getByRole("button", { name: "Complete Sunlight", exact: true });
  await complete.evaluate(button => button.addEventListener("mousedown", event => event.preventDefault()));
  await complete.click();
  await expect(page.getByRole("button", { name: "Undo Sunlight", exact: true })).toBeVisible();
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("06:30");
});

test("preserves keyboard focus when leaving a time field for its Clear button", async ({ page }) => {
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByLabel("Wake time", { exact: true }).fill("06:30");
  const clear = page.getByRole("button", { name: "Clear Wake time", exact: true });
  await clear.focus();
  await expect(clear).toBeFocused();
  await clear.press("Enter");
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("");
});

test("allows repeated exercise-time edits and clearing without undoing completion", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-06T19:00:00Z"));
  await page.goto("/");
  const card = page.locator('[data-habit-card-id="habit-exercise"]');
  await page.getByRole("button", { name: "Complete Exercise", exact: true }).click();
  await card.locator(".exercise-details summary").click();
  const time = card.getByLabel("Time of day", { exact: true });
  await time.focus();
  const original = await time.elementHandle();
  for (const value of ["07:00", "07:20", "07:35"]) {
    await time.fill(value);
    await time.dispatchEvent("change");
    expect(await original!.evaluate((node) => node.isConnected && document.activeElement === node)).toBe(true);
  }
  await card.getByRole("button", { name: "Clear Time of day", exact: true }).click();
  await expect(time).toHaveValue("");
  await expect(page.getByRole("button", { name: "Undo Exercise", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await card.locator(".exercise-details summary").click();
  await expect(time).toHaveValue("");
  await expect(page.getByRole("button", { name: "Undo Exercise", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("advances Monday to Tuesday at midnight and keeps Monday's completions", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-06T06:59:30Z") });
  await page.goto("/");
  await expect(page.getByLabel("Day options, Monday, October 5", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Complete Sunlight", exact: true }).click();
  await page.clock.fastForward(40_000);
  await expect(page.getByLabel("Day options, Tuesday, October 6", { exact: true })).toBeVisible();
  await expect(page.locator("#dayProgressTitle strong")).toHaveText("0 of 6");
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(page.locator("#dayProgressTitle strong")).toHaveText("1 of 6");
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(page.getByLabel("Day options, Tuesday, October 6", { exact: true })).toBeVisible();
});

test("refreshes Today's date on resume and an overnight reopen", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-05T19:00:00Z"));
  await page.goto("/");
  await page.getByRole("button", { name: "Complete Sunlight", exact: true }).click();
  await page.clock.setFixedTime(new Date("2026-10-06T15:00:00Z"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByLabel("Day options, Tuesday, October 6", { exact: true })).toBeVisible();
  await expect(page.locator("#dayProgressTitle strong")).toHaveText("0 of 6");
  await page.clock.setFixedTime(new Date("2026-10-07T15:00:00Z"));
  await page.reload();
  await expect(page.getByLabel("Day options, Wednesday, October 7", { exact: true })).toBeVisible();
  await expect(page.locator("#dayProgressTitle strong")).toHaveText("0 of 6");
});

test("keeps a before-midnight time edit attached to its original day", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-10-06T06:59:30Z") });
  await page.goto("/");
  await openTodayHealth(page);
  const wake = page.getByLabel("Wake time", { exact: true });
  await wake.fill("06:30");
  await page.clock.fastForward(40_000);
  await wake.fill("06:45");
  await wake.blur();
  await expect(page.getByLabel("Day options, Tuesday, October 6", { exact: true })).toBeVisible();
  await expect(wake).toHaveValue("");
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(wake).toHaveValue("06:45");
});
