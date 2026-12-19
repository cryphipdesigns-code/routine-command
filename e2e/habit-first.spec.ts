import { expect, test } from "@playwright/test";
import { openTodayHealth } from "./health-panel";

test.use({ timezoneId: "America/Los_Angeles" });

test("lands on one-tap habit check-ins and makes Avoids easy to reach", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-02T20:00:00Z"));
  await page.goto("/");
  const habits = page.getByRole("heading", { name: "Habits", exact: true });
  const read = page.getByRole("button", { name: "Complete 15 min Read", exact: true });
  await expect(habits).toBeInViewport();
  await expect(read).toBeInViewport({ ratio: 1 });
  await expect(page.locator("[data-today-health]")).not.toHaveAttribute("open", "");
  await expect(page.getByRole("button", { name: "Connect Apple Health" })).toBeHidden();
  await expect(page.getByText(/Operating level|Log behavior|Recorded behaviors/i)).toHaveCount(0);
  await read.click();
  await expect(page.getByRole("button", { name: "Undo 15 min Read", exact: true })).toBeVisible();

  await page.locator('[data-view="habits"]:visible').first().click();
  await page.getByRole("button", { name: "Add habit" }).click();
  await expect(page.locator("#habitForm")).not.toContainText("Operating-level curve");
  await page.getByLabel("Name").fill("No soda");
  await page.getByRole("radio", { name: /Avoid/ }).check();
  await page.locator("#habitForm").getByRole("button", { name: "Add habit", exact: true }).click();
  await page.locator('[data-view="today"]:visible').first().click();
  const avoids = page.locator('[data-today-disclosure="avoids"] > summary');
  await expect(avoids).toBeInViewport();
  await avoids.click();
  await expect(page.getByRole("button", { name: "Held: No soda", exact: true })).toBeInViewport();
  await page.getByRole("button", { name: "Held: No soda", exact: true }).click();
  await page.reload();
  await avoids.click();
  await expect(page.getByRole("button", { name: "Undo held: No soda", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Undo 15 min Read", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("health keeps filling optional signals and supplying trends without taking over check-in", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-02T20:00:00Z"));
  await page.goto("/");
  await page.locator('[data-view="settings"]:visible').first().click();
  const exportData = `<HealthData><Record type="HKCategoryTypeIdentifierSleepAnalysis" value="HKCategoryValueSleepAnalysisAsleepCore" sourceName="Fixture Watch" startDate="2026-11-01 23:00:00 -0800" endDate="2026-11-02 06:30:00 -0800"/>
    <Workout workoutActivityType="HKWorkoutActivityTypeRunning" sourceName="Fixture Watch" startDate="2026-11-02 08:00:00 -0800" endDate="2026-11-02 08:25:00 -0800" duration="25" durationUnit="min" totalEnergyBurned="300" totalEnergyBurnedUnit="kcal"/></HealthData>`;
  await page.locator("#appleHealthFile").setInputFiles({ name: "export.xml", mimeType: "application/xml", buffer: Buffer.from(exportData) });
  await expect(page.locator(".health-settings").getByRole("status")).toContainText("Added 2 samples.");
  await page.locator('[data-view="today"]:visible').first().click();
  await expect(page.getByRole("button", { name: "Completed from Apple Health: Exercise" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sleep", exact: true })).toBeHidden();
  await openTodayHealth(page);
  await expect(page.getByRole("region", { name: "Sleep", exact: true })).toContainText("7h 30m");
  await expect(page.getByLabel("Wake time", { exact: true })).toHaveValue("06:30");
  await page.locator('[data-view="review"]:visible').first().click();
  await page.getByRole("button", { name: "Trends", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Habit adherence" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Apple Health averages" })).toBeHidden();
  await page.locator("[data-trend-health] > summary").click();
  const healthTrends = page.getByRole("region", { name: "Apple Health averages" });
  await expect(healthTrends).toContainText("7h 30m");
  await expect(healthTrends).toContainText("300 kcal avg");
  await expect(healthTrends).not.toContainText("Calories burned");
});
