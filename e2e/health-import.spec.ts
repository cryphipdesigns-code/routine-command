import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test.use({ timezoneId: "America/Los_Angeles" });

const heart = "HKQuantityTypeIdentifierHeartRate";
const dietaryEnergy = "HKQuantityTypeIdentifierDietaryEnergyConsumed";

function record(type: string, time: string, value: number, source: string, device = ""): string {
  const date = `2026-11-01 ${time}`;
  const unit = type === heart ? "count/min" : "kcal";
  return `<Record type="${type}" sourceName="${source}" startDate="${date}" endDate="${date}"
    creationDate="${date}" unit="${unit}" value="${value}" device="${device}">
    <MetadataEntry key="test-source" value="simulated"/>
  </Record>`;
}

function appleExport(records: string): Buffer {
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
    <!DOCTYPE HealthData [<!ELEMENT HealthData (Record*)>]>
    <HealthData locale="en_US">${records}</HealthData>`);
}

test("imports, reviews, and restores local Apple Health samples independently of habit data", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-01T21:00:00Z"));
  await page.goto("/");
  await page.getByRole("button", { name: "Complete Sunlight", exact: true }).click();
  const settings = page.locator('[data-view="settings"]:visible').first();
  const today = page.locator('[data-view="today"]:visible').first();
  const settingsPanel = page.locator(".health-settings");
  const fileStatus = settingsPanel.getByRole("status");
  const firstReading = record(heart, "01:15:00 -0700", 60, "Watch", "&lt;HKDevice: 0x123&gt;");
  const secondReading = record(heart, "01:20:00 -0800", 72, "Watch");
  const intake = record(dietaryEnergy, "09:20:00 -0800", 1464.4, "Nutrition &amp; Tracker").replace('unit="kcal"', 'unit="kJ"');
  const otherSource = record(heart, "01:10:00 -0800", 110, "Other Watch");
  const futureReading = record(heart, "16:00:00 -0800", 99, "Watch");

  await settings.click();
  await settingsPanel.locator("#appleHealthFile").setInputFiles({
    name: "export.xml",
    mimeType: "application/xml",
    buffer: appleExport(firstReading + secondReading + intake + otherSource + futureReading),
  });
  await expect(fileStatus).toHaveText("Added 5 samples. 0 already stored.");

  const thirdReading = record(heart, "01:50:00 -0800", 80, "Watch");
  await settingsPanel.locator("#appleHealthFile").setInputFiles({
    name: "export.xml",
    mimeType: "application/xml",
    buffer: appleExport(firstReading.replace("0x123", "0x456") + secondReading + thirdReading),
  });
  await expect(fileStatus).toHaveText("Added 1 samples. 2 already stored.");
  await settingsPanel.locator("#appleHealthFile").setInputFiles({
    name: "bad.xml", mimeType: "application/xml", buffer: Buffer.from("<not-health-data/>"),
  });
  await expect(fileStatus).toContainText("Choose a valid export.xml");

  await today.click();
  const panel = page.locator(".today-view [data-health-panel]");
  await expect(panel).toContainText("80 bpm");
  await expect(panel).not.toContainText("99 bpm");
  await panel.getByText("Hourly ranges from the latest source").click();
  const hours = panel.getByRole("table");
  await expect(hours.getByRole("row", { name: /GMT-7/ })).toContainText("60");
  await expect(hours.getByRole("row", { name: /GMT-8/ }).getByRole("cell")).toHaveText(["72", "80", "76", "2"]);
  await panel.getByText("1 recorded entry").click();
  await expect(panel).toContainText("350 kcal");
  await expect(panel).toContainText("Nutrition & Tracker");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(panel).toContainText("No heart rate readings for this date.");
  await page.getByRole("button", { name: "Next day", exact: true }).click();

  await page.reload();
  await expect(panel).toContainText("80 bpm");
  await expect(page.getByRole("button", { name: "Undo Sunlight", exact: true })).toBeVisible();
  await settings.click();

  const healthDownload = page.waitForEvent("download");
  await settingsPanel.getByRole("button", { name: "Export health backup" }).click();
  const backup = await readFile(await (await healthDownload).path());
  const data = JSON.parse(backup.toString());
  expect(data.samples).toHaveLength(6);
  expect(data.samples[0].attributes.startDate).toBe("2026-11-01 01:15:00 -0700");
  expect(data.samples[0].metadata).toEqual([["test-source", "simulated"]]);
  expect(data.samples.find((sample: { attributes: { type: string } }) => sample.attributes.type === dietaryEnergy).attributes.unit).toBe("kJ");
  const habitDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON backup" }).click();
  const habitBackup = await readFile(await (await habitDownload).path(), "utf8");
  expect(habitBackup).not.toContain("Nutrition & Tracker");

  page.once("dialog", dialog => dialog.accept());
  await settingsPanel.getByRole("button", { name: "Delete health history" }).click();
  await expect(fileStatus).toHaveText("Local health history deleted.");
  await today.click();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("No heart rate readings for this date.");
  await settings.click();
  await settingsPanel.locator("#healthBackupFile").setInputFiles({
    name: "health.json", mimeType: "application/json", buffer: backup,
  });
  await expect(fileStatus).toHaveText("Added 6 samples. 0 already stored.");
  await today.click();
  await expect(panel).toContainText("80 bpm");
  await expect(page.getByRole("button", { name: "Undo Sunlight", exact: true })).toBeVisible();
});

test("drives the whole dashboard from imported data, applies newer UUID revisions, and exports a date range", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-02T22:15:00Z"));
  await page.goto("/");
  const settings = page.locator('[data-view="settings"]:visible').first();
  const today = page.locator('[data-view="today"]:visible').first();
  const health = page.locator(".health-settings");
  const status = health.getByRole("status");
  const date = "2026-11-02";
  const prefix = "HKQuantityTypeIdentifier";
  const quantity = (name: string, start: string, end: string, unit: string, value: number, extra = "") =>
    `<Record type="${prefix}${name}" startDate="${start}" endDate="${end}" unit="${unit}" value="${value}" sourceName="Fixture" ${extra}/>`;
  const at = (time: string) => `${date} ${time}:00 -0800`;
  const points = [
    quantity("HeartRate", at("13:30"), at("13:30"), "count/min", 72, 'uuid="fixture-heart"'),
    quantity("RestingHeartRate", at("06:00"), at("06:00"), "count/min", 54),
    quantity("HeartRateVariabilitySDNN", at("06:00"), at("06:00"), "ms", 67),
    quantity("BasalEnergyBurned", at("00:00"), at("14:15"), "kcal", 1180),
    quantity("ActiveEnergyBurned", at("06:00"), at("14:00"), "kcal", 660),
    quantity("StepCount", at("06:00"), at("14:00"), "count", 8420),
    quantity("DietaryEnergyConsumed", at("12:45"), at("12:45"), "kcal", 1650),
    quantity("DietaryProtein", at("12:45"), at("12:45"), "g", 118),
    quantity("DietaryCarbohydrates", at("12:45"), at("12:45"), "g", 184),
    quantity("DietaryFatTotal", at("12:45"), at("12:45"), "g", 48),
    `<Record type="HKCategoryTypeIdentifierSleepAnalysis" startDate="2026-11-01 22:30:00 -0800" endDate="${at("06:12")}" sourceName="Fixture" value="HKCategoryValueSleepAnalysisAsleepCore"/>`,
    `<Workout workoutActivityType="HKWorkoutActivityTypeRunning" sourceName="Fixture" startDate="${at("08:00")}" endDate="${at("08:42")}" duration="42" durationUnit="min"/>`,
  ];
  await settings.click();
  await health.locator("#appleHealthFile").setInputFiles({ name: "export.xml", mimeType: "application/xml", buffer: appleExport(points.join("")) });
  await expect(status).toContainText("Added 12 samples.");
  const payload = {
    format: "routine-command-health-transfer", version: 1, samples: [{
      type: heart, sourceName: "Fixture", uuid: "fixture-heart", startDate: at("13:30"), endDate: at("13:30"),
      modifiedDate: at("14:00"), value: "75", unit: "count/min",
    }],
  };
  const json = Buffer.from(JSON.stringify(payload));
  await health.locator("#healthBackupFile").setInputFiles({ name: "shortcut.json", mimeType: "application/json", buffer: json });
  await expect(status).toContainText("Updated 1 source revisions.");
  await health.locator("#healthBackupFile").setInputFiles({ name: "shortcut.json", mimeType: "application/json", buffer: json });
  await expect(status).toHaveText("Added 0 samples. 1 already stored.");

  await today.click();
  await expect(page.locator(".heart-reading")).toContainText("75 bpm");
  await expect(page.locator(".physiology-panel")).toContainText("7h 42m");
  await expect(page.locator(".physiology-panel")).toContainText("54 bpm");
  await expect(page.locator(".nutrition-panel")).toContainText("-190 kcal");
  await expect(page.locator(".nutrition-panel")).toContainText("8,420");
  await expect(page.locator(".nutrition-panel")).toContainText("42 min");
  await expect(page.locator(".macro-bar span")).toHaveCount(3);

  await settings.click();
  await health.getByText("Export a date range").click();
  await health.getByLabel("From", { exact: true }).fill(date);
  await health.getByLabel("Through", { exact: true }).fill(date);
  const download = page.waitForEvent("download");
  await health.getByRole("button", { name: "CSV", exact: true }).click();
  const csv = await readFile(await (await download).path(), "utf8");
  expect(csv).toContain("type,start,end,value,unit,source");
  expect(csv).toContain('"75","count/min","Fixture"');
});
