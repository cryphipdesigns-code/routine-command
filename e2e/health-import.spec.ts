import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { openTodayHealth } from "./health-panel";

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

async function healthZip(xml: Buffer, entry = "apple_health_export/export.xml"): Promise<Buffer> {
  const zip = new ZipWriter(new BlobWriter());
  await zip.add(entry, new TextReader(xml.toString("utf8")), { useWebWorkers: false, level: 6 });
  await zip.add("apple_health_export/export_cda.xml", new TextReader("not read by Routine Command"));
  return Buffer.from(await (await zip.close()).arrayBuffer());
}

test("imports the original Apple Health ZIP and uses correctly dated data in Daily Signals", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-15T17:30:00Z"));
  await page.goto("/");
  await openTodayHealth(page);
  await page.getByRole("button", { name: "Connect Apple Health" }).click();
  const health = page.locator(".health-settings");
  const status = health.getByRole("status");
  const picker = health.locator("#appleHealthFile");
  const at = (time: string, day = "15") => `2026-12-${day} ${time}:00 -0800`;
  const quantity = (name: string, start: string, end: string, value: number, source = "Watch") =>
    `<Record type="HKQuantityTypeIdentifier${name}" startDate="${start}" endDate="${end}" unit="kcal" value="${value}" sourceName="${source}"/>`;
  const sleep = (start: string, end: string, value: string) =>
    `<Record type="HKCategoryTypeIdentifierSleepAnalysis" startDate="${start}" endDate="${end}" sourceName="Watch" value="HKCategoryValueSleepAnalysis${value}"/>`;
  const records = [
    sleep(at("22:30", "14"), at("02:30"), "AsleepCore"),
    sleep(at("02:30"), at("03:00"), "Awake"),
    sleep(at("03:00"), at("06:30"), "AsleepREM"),
    quantity("BasalEnergyBurned", at("00:00"), at("09:00"), 610),
    quantity("ActiveEnergyBurned", at("07:00"), at("09:00"), 400),
    quantity("DietaryEnergyConsumed", at("19:29", "11"), at("19:29", "11"), 1700.5, "Food log"),
    quantity("DietaryEnergyConsumed", at("07:50"), at("07:50"), 265.85, "Food log"),
    quantity("DietaryEnergyConsumed", at("08:45"), at("08:45"), 150, "Food log"),
    `<Workout workoutActivityType="HKWorkoutActivityTypeRunning" sourceName="Watch" startDate="${at("07:15")}" endDate="${at("07:50")}" duration="35" durationUnit="min">
      <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="${at("07:15")}" endDate="${at("07:50")}" sum="300" unit="kcal"/>
    </Workout>`,
    `<Workout workoutActivityType="HKWorkoutActivityTypeWalking" sourceName="Watch" startDate="${at("10:00", "12")}" endDate="${at("10:25", "12")}" duration="25" durationUnit="min" totalEnergyBurned="115" totalEnergyBurnedUnit="kcal"/>`,
  ];
  const xml = appleExport(records.join(""));
  const zip = { name: "export.zip", mimeType: "application/zip", buffer: await healthZip(xml) };
  const badZip = { ...zip, buffer: await healthZip(xml, "apple_health_export/other.xml") };
  await picker.setInputFiles(badZip);
  await expect(status).toContainText("Choose a valid export.xml or export ZIP");

  // A bogus pasted daily total from the old flow must not mask real meals.
  await health.getByText("Existing iPhone Shortcut (optional)", { exact: true }).click();
  await health.getByRole("button", { name: "Enable iPhone Shortcut" }).click();
  await health.getByRole("textbox", { name: "Paste the result copied by Shortcuts" }).fill("0");
  await health.getByRole("button", { name: "Import pasted result" }).click();
  await expect(status).toHaveText("Synced 0 kcal consumed for today.");

  const chooser = page.waitForEvent("filechooser");
  await health.getByRole("button", { name: "Import Apple Health export" }).click();
  await (await chooser).setFiles(zip);
  await expect(status).toHaveText("Added 10 samples. 0 already stored.");
  await picker.setInputFiles(zip);
  await expect(status).toHaveText("Added 0 samples. 10 already stored.");

  await page.locator('[data-view="today"]:visible').first().click();
  await openTodayHealth(page);
  const intake = page.getByRole("spinbutton", { name: "Calories consumed" });
  await expect(intake).toHaveValue("416");
  await expect(page.locator('[data-checkin-time="bedTime"]')).toHaveValue("22:30");
  await expect(page.locator('[data-checkin-time="wakeTime"]')).toHaveValue("06:30");
  await expect(page.locator(".physiology-panel")).toContainText("7h 30m");
  const nutrition = page.locator(".nutrition-panel");
  const energyTile = (label: string) => nutrition.locator(".command-metric").filter({ has: page.getByText(label, { exact: true }) });
  await expect(energyTile("Calories burned")).toContainText("1,010 kcal");
  await expect(energyTile("Net calories")).toContainText("-594 kcal");
  await expect(page.getByRole("region", { name: "Workouts", exact: true })).toContainText("35 min · 300 kcal");
  await expect(page.locator(".health-overview")).not.toContainText("Unavailable");
  await expect(page.getByText("More health data", { exact: true })).toHaveCount(0);
  const exercise = page.locator('[data-habit-card-id="habit-exercise"]');
  await expect(exercise).toContainText("Done via Apple Health");
  await exercise.getByText("Workout details").click();
  await expect(exercise).toContainText("Running");
  await expect(exercise).toContainText("300 kcal");
  for (let days = 0; days < 3; days++) await page.getByRole("button", { name: "Previous day", exact: true }).click();
  const earlierWorkout = page.getByRole("region", { name: "Workouts", exact: true });
  await expect(earlierWorkout).toContainText("Walking");
  await expect(earlierWorkout).toContainText("25 min · 115 kcal");
  await expect(page.locator(".nutrition-panel")).toHaveCount(0);
  await page.getByLabel(/^Day options/).click();
  await page.getByRole("button", { name: "Jump to today", exact: true }).click();
  await page.reload();
  await openTodayHealth(page);
  await expect(intake).toHaveValue("416");
  await page.getByRole("button", { name: "Manage Apple Health" }).click();
  await expect(health.getByRole("button", { name: "Import Apple Health export" })).toBeVisible();
});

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
  await openTodayHealth(page);
  const panel = page.locator(".today-view [data-health-panel]");
  await expect(panel).toContainText("80 bpm");
  await expect(panel).not.toContainText("99 bpm");
  const heartHeading = panel.getByRole("heading", { name: "Heart rate", exact: true });
  await expect(heartHeading).toBeHidden();
  await panel.getByText("More health data", { exact: true }).click();
  await panel.getByText("Hourly ranges from the latest source").click();
  const hours = panel.getByRole("table");
  await expect(hours.getByRole("row", { name: /GMT-7/ })).toContainText("60");
  await expect(hours.getByRole("row", { name: /GMT-8/ }).getByRole("cell")).toHaveText(["72", "80", "76", "2"]);
  await panel.getByText("1 recorded entry").click();
  await expect(panel).toContainText("350 kcal");
  await expect(panel).toContainText("Nutrition & Tracker");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Previous day", exact: true }).click();
  await expect(panel.getByText("More health data", { exact: true })).toHaveCount(0);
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
  await expect(panel).toBeEmpty();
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
  await expect(page.locator(".extra-health")).toContainText("54 bpm");
  await expect(page.locator(".nutrition-panel")).toContainText("-190 kcal");
  await expect(page.locator(".extra-health")).toContainText("8,420");
  await expect(page.locator(".workout-panel")).toContainText("42 min");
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
