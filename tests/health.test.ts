import { describe, expect, it } from "vitest";
import { appleHealthParser, makeHealthSample, metric, parseAppleHealth, parseHealthJson, parseShortcutCalorieTotal, plainShortcutCalories, summarizeHealthDay, type HealthSample } from "../src/domain/health";
import { dayTimeline, hour } from "../src/domain/operating";
import { renderHealthDay } from "../src/views/health";

const date = "2026-09-09";
const { start, end } = dayTimeline(date);
const at = (offset: number) => new Date(start + offset * hour).toISOString();
const importedAt = at(24);

function sample(type: string, from: number, through: number, value: string | number, unit: string, sourceName = "Watch", extra = {}): HealthSample {
  return makeHealthSample({ type, startDate: at(from), endDate: at(through), sourceName, value: String(value), unit, ...extra }, [], importedAt)!;
}

describe("Apple Health data", () => {
  it("sums every copied calorie entry without misreading structured data or unrelated text", () => {
    for (const value of ["0 0 0 1709.31 0 0 0 415.85", "0\n1,709.31 kcal\n415.85 kcal", "[0,1709.31,415.85]", "0, 1709.31, 415.85"]) {
      expect(plainShortcutCalories(value)?.total).toBe(2125.16);
    }
    expect(plainShortcutCalories("1,450 kcal")).toEqual({ total: 1450, count: 1 });
    expect(plainShortcutCalories("0 breakfast 415.85")).toBeNull();
    expect(plainShortcutCalories('{"samples":[]}')).toBeNull();
    expect(parseShortcutCalorieTotal(`RC Calories|${date}|0\n1709.31\n415.85`, importedAt)?.value).toBe(2125.16);
  });

  it("streams XML categories, workouts, quantities and metadata through the shared validator", async () => {
    const parser = appleHealthParser(importedAt);
    parser.write('<?xml version="1.0"?><!DOCTYPE HealthData [<!ELEMENT HealthData ANY>]><HealthData>');
    parser.write(`<Record type="${metric.sleep}" sourceName="Watch" startDate="${at(-1)}" endDate="${at(6)}" value="HKCategoryValueSleepAnalysisAsleepCore"/>`);
    parser.write(`<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" sourceName="Watch" startDate="${at(7)}" endDate="${at(7.5)}"><WorkoutStatistics type="${metric.active}" sum="100" unit="kcal"/><MetadataEntry key="HKTimeZone" value="Etc/UTC"/></Workout>`);
    parser.write(`<Record type="HKQuantityTypeIdentifierDietaryVitaminC" unit="mg" value="25" sourceName="Nutrition" startDate="${at(8)}" endDate="${at(8)}"/></HealthData>`);
    const result = parser.finish();
    expect(result.samples.map(item => item.value)).toEqual([null, 30, 25]);
    expect(result.samples[1]?.metadata).toEqual([["HKTimeZone", "Etc/UTC"]]);
    expect(result.samples[1]?.workoutDetails?.[0]?.attributes.sum).toBe("100");
    await expect(parseAppleHealth(new Blob(["<HealthData><!"], { type: "text/xml" }), importedAt)).rejects.toThrow();
  });

  it("imports incremental Shortcut and retains compatibility with the original backup shape", () => {
    const heart = sample(metric.heart, 7, 7, 72, "count/min");
    const file = { format: "routine-command-health-transfer", version: 1, samples: [heart.attributes] };
    expect(parseHealthJson(JSON.stringify(file), importedAt)[0]).toMatchObject({ id: heart.id, value: 72 });
    const { end: _end, ...oldSample } = heart;
    const backup = { format: "routine-command-health", version: 1, samples: [oldSample] };
    expect(parseHealthJson(JSON.stringify(backup), importedAt)).toEqual([heart]);
    expect(() => parseHealthJson(JSON.stringify({ ...file, samples: [{ ...heart.attributes, sourceName: "" }] }), importedAt)).toThrow();
  });

  it("uses same-source energy, deduplicates overlapping intervals, and keeps unavailable values null", () => {
    const data = summarizeHealthDay([
      sample(metric.steps, 7, 9, 1000, "count"),
      sample(metric.steps, 7, 8, 700, "count"),
      sample(metric.steps, 7, 9, 500, "count", "Phone"),
      sample(metric.resting, 0, 24, 1500, "kcal"),
      sample(metric.active, 7, 9, 360, "kcal"),
      sample(metric.active, 7, 9, 450, "kcal", "Phone"),
      sample(metric.intake, 12, 12, 1300, "kcal", "Nutrition"),
      sample(metric.intake, 12, 12, 1300, "kcal", "Mirror"),
      sample(metric.sleep, -2, 5, "HKCategoryValueSleepAnalysisAsleepCore", ""),
      sample(metric.sleep, -1, 4, "HKCategoryValueSleepAnalysisAsleepUnspecified", ""),
      sample(metric.workout, 7, 8, "", "", "Watch", { workoutActivityType: "Running", duration: "55", durationUnit: "min" }),
      sample(metric.workout, 7, 8, "", "", "Phone", { workoutActivityType: "Running", duration: "50", durationUnit: "min" }),
      sample(metric.hrv, 5, 5, 0.063, "s"),
    ], date, end);
    expect(data).toMatchObject({ steps: 1200, expended: 1860, balance: -560, intake: 1300, sleep: 420, exercise: 55, hrv: { value: 63 }, macros: [null, null, null] });
    expect(data.buckets.every(bucket => bucket.count === 0)).toBe(true);
    expect(summarizeHealthDay([sample(metric.active, 7, 8, 100, "kcal")], date, end)).toMatchObject({
      active: 100, intake: null, expended: null, balance: null, steps: null,
    });
  });

  it("shows partial calorie burn with its cutoff, never an all-day net on incomplete data", () => {
    const recorded = [sample(metric.resting, 0, 18, 1150, "kcal"), sample(metric.active, 6, 18, 450, "kcal"), sample(metric.intake, 12, 12, 500, "kcal")];
    expect(summarizeHealthDay(recorded, date, end)).toMatchObject({ burnThrough: 1600, expendedThrough: start + 18 * hour, expended: null, balance: null });
    const html = renderHealthDay(recorded, date, end, false, false, true);
    expect(html).toContain("Calories burned");
    expect(html).toContain("Through");
    expect(html).toContain("Not received for this date: sleep.");
    expect(html).not.toMatch(/Net calories|More health data|No workout/);
    expect(renderHealthDay([], date, end, false, false, true)).toContain("No Apple Health readings for this date.");
    expect(renderHealthDay([], date, end, false, false, false)).toBe("");
  });
});
