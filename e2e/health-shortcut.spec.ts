import { expect, test } from "@playwright/test";
import { openTodayHealth } from "./health-panel";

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
  await openTodayHealth(page);
  await page.getByRole("button", { name: "Connect Apple Health" }).click();
  const health = page.locator(".health-settings");
  await health.getByText("Existing iPhone Shortcut (optional)", { exact: true }).click();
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
  await openTodayHealth(page);
  await expect(sync).toBeVisible();
  await expect(page.locator(".heart-reading")).toContainText("73 bpm");
});

test("a Shortcut batch fills daily signals and credits a recorded workout while preserving manual entries", async ({ page }) => {
  const date = "2026-12-15";
  const at = (time: string, day = date) => `${day}T${time}:00-08:00`;
  const sample = (type: string, startDate: string, endDate: string, value: string | number, unit = "kcal", sourceName = "Fixture Watch") =>
    ({ type, startDate, endDate, value, unit, sourceName });
  const energy = "HKQuantityTypeIdentifier";
  const payload = JSON.stringify({ format: "routine-command-health-transfer", version: 1, samples: [
    sample("HKCategoryTypeIdentifierSleepAnalysis", at("22:30", "2026-12-14"), at("02:30"), "Core", ""),
    sample("HKCategoryTypeIdentifierSleepAnalysis", at("03:00"), at("06:30"), "REM", ""),
    sample(energy + "ActiveEnergyBurned", at("07:00"), at("09:00"), 400),
    sample(energy + "BasalEnergyBurned", at("00:00"), at("09:00"), 610),
    sample(energy + "DietaryEnergyConsumed", at("08:00"), at("08:00"), 650, "kcal", "Food log"),
    { type: "HKWorkoutTypeIdentifier", sourceName: "Fixture Watch", startDate: at("07:15"), endDate: at("07:50"),
      workoutActivityType: "Running", duration: 35, durationUnit: "min", totalEnergyBurned: 300, totalEnergyBurnedUnit: "kcal" },
  ] });
  await page.clock.setFixedTime(new Date("2026-12-15T17:30:00Z"));
  await page.addInitScript(transfer => {
    localStorage.setItem("routine-command-health-shortcut-v1", "enabled");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => transfer } });
  }, payload);
  await page.goto("/");
  await openTodayHealth(page);
  const wakeInput = page.locator('[data-checkin-time="wakeTime"]');
  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  await expect(page.getByText(/Received sleep, food calories, active calories, resting calories, workouts/)).toBeVisible();
  await expect(wakeInput).toHaveValue("06:30");
  await expect(page.locator('[data-checkin-time="bedTime"]')).toHaveValue("22:30");
  await expect(page.locator(".physiology-panel")).toContainText("7h 30m");
  await expect(page.getByRole("spinbutton", { name: "Calories consumed" })).toHaveValue("650");
  await expect(page.locator(".nutrition-panel")).toContainText("1,010 kcal");
  await expect(page.locator(".nutrition-panel")).toContainText("-360 kcal");
  const exercise = page.locator('[data-habit-card-id="habit-exercise"]');
  await expect(exercise).toContainText("Done via Apple Health");
  await exercise.getByText("Workout details").click();
  await expect(exercise).toContainText("Running");
  await expect(exercise).toContainText("300 kcal");
  await wakeInput.fill("07:15");
  await wakeInput.blur();
  await exercise.getByRole("button", { name: "Mark exercise as missed" }).click();
  await expect(exercise).toContainText("Skipped");
  await expect(wakeInput).toHaveValue("07:15");
  await page.reload();
  await expect(exercise).toContainText("Skipped");
  await expect(page.locator('[data-checkin-time="bedTime"]')).toHaveValue("22:30");
  await exercise.getByText("Workout details").click();
  await exercise.getByRole("button", { name: "Use Apple Health check-in" }).click();
  await expect(exercise).toContainText("Done via Apple Health");
});

test("imports a dated calorie total, updates it without double counting, and offers manual paste", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-15T17:30:00Z") });
  await page.addInitScript(() => {
    localStorage.setItem("routine-command-health-shortcut-v1", "enabled");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => {
      const text = sessionStorage.getItem("test-clipboard");
      if (text === null) throw new DOMException("Paste denied", "NotAllowedError");
      return text;
    } } });
  });
  await page.goto("/");

  await page.locator('[data-view="settings"]:visible').first().click();
  const health = page.locator(".health-settings");
  const status = health.getByRole("status");
  await page.evaluate(() => document.addEventListener("click", event => {
    if ((event.target as HTMLElement).closest('[data-action="run-health-shortcut"]')) event.preventDefault();
  }));
  await health.getByRole("link", { name: "Run iPhone Shortcut" }).click();
  await expect(status).toContainText("switch back here and tap Sync Apple Health");
  await health.getByRole("button", { name: "Sync Apple Health" }).click();
  await expect(status).toContainText("Clipboard access was blocked");
  await health.getByRole("textbox", { name: "Paste the result copied by Shortcuts" }).fill("RC Calories|2026-12-15|1,450 kcal");
  await health.getByRole("button", { name: "Import pasted result" }).click();
  await expect(status).toHaveText("Synced 1,450 kcal consumed for today.");

  await page.locator('[data-view="today"]:visible').first().click();
  await openTodayHealth(page);
  const intake = page.getByRole("spinbutton", { name: "Calories consumed" });
  await expect(intake).toHaveValue("1450");
  await page.evaluate(() => sessionStorage.setItem("test-clipboard", "RC Calories|2026-12-15|1575"));
  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  await expect(intake).toHaveValue("1575");
  await page.reload();
  await openTodayHealth(page);
  await expect(intake).toHaveValue("1575");
  await page.getByRole("button", { name: "Next day", exact: true }).click();
  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  await expect(intake).toHaveValue("");
});

test("accepts a plain calorie result while the iPhone clipboard prompt is still pending", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:30:00Z"));
  await page.addInitScript(() => {
    localStorage.setItem("routine-command-health-shortcut-v1", "enabled");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: () => new Promise(resolve => {
      window.addEventListener("late-clipboard-reply", () => resolve("RC Calories|2026-12-15|999"), { once: true });
    }) } });
  });
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  const input = page.getByRole("textbox", { name: "Paste the result copied by Shortcuts" });
  await expect(input).toBeVisible();
  await input.fill("Total Calories: 1,450 kcal");
  await page.getByRole("button", { name: "Import pasted result" }).click();
  const intake = page.getByRole("spinbutton", { name: "Calories consumed" });
  await expect(intake).toHaveValue("1450");
  await expect(page.getByText("Synced 1,450 kcal consumed for today.")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("late-clipboard-reply")));
  await page.reload();
  await openTodayHealth(page);
  await expect(intake).toHaveValue("1450");
});

test("previews and imports all eight copied calorie entries instead of the first zero", async ({ page }) => {
  const copied = "0 0 0 1709.31 0 0 0 415.85";
  await page.clock.install({ time: new Date("2026-12-15T17:30:00Z") });
  await page.addInitScript(() => {
    localStorage.setItem("routine-command-health-shortcut-v1", "enabled");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      readText: async () => "0",
    } });
  });
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  const input = page.getByRole("textbox", { name: "Paste the result copied by Shortcuts" });
  await expect(input).toHaveValue("0");
  await page.getByRole("button", { name: "Import pasted result" }).click();
  const intake = page.getByRole("spinbutton", { name: "Calories consumed" });
  await expect(intake).toHaveValue("0");

  await page.getByRole("button", { name: "Sync Apple Health" }).click();
  await input.fill(copied);
  await expect(page.locator("[data-shortcut-calorie-preview]")).toContainText("2,125.16 kcal for today · 8 entries");
  await expect(intake).toHaveValue("0");
  await page.getByRole("button", { name: "Import pasted result" }).click();
  await expect(page.getByText("Synced 2,125.16 kcal consumed for today.")).toBeVisible();
  await expect(intake).toHaveValue("2125");
  await page.reload();
  await openTodayHealth(page);
  await expect(intake).toHaveValue("2125");
});
