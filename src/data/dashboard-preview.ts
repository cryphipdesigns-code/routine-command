import { makeHealthSample, metric, type HealthSample } from "../domain/health";
import { dayTimeline, hour, provisionalCurve } from "../domain/operating";
import type { BehaviorOccurrence } from "../types";

export function dashboardPreview(date: string) {
  const { start } = dayTimeline(date);
  const now = start + 14.25 * hour;
  const at = (hours: number) => new Date(start + hours * hour).toISOString();
  const samples: HealthSample[] = [];
  const add = (type: string, start: number, end: number, value: string | number, unit: string, sourceName = "Preview Watch", extra = {}) => {
    const sample = makeHealthSample({ type, startDate: at(start), endDate: at(end), value: String(value), unit, sourceName, ...extra }, [], at(14.25));
    if (sample) samples.push(sample);
  };
  add(metric.sleep, -1.8, 1.2, "HKCategoryValueSleepAnalysisAsleepCore", "");
  add(metric.sleep, 1.35, 4.15, "HKCategoryValueSleepAnalysisAsleepDeep", "");
  add(metric.sleep, 4.25, 6.15, "HKCategoryValueSleepAnalysisAsleepREM", "");
  add(metric.restingHeart, 6, 6, 54, "count/min");
  add(metric.hrv, 5.7, 5.7, 67, "ms");
  add(metric.sleep, -24.9, -18, "HKCategoryValueSleepAnalysisAsleepCore", "");
  add(metric.restingHeart, -18, -18, 57, "count/min");
  add(metric.hrv, -18, -18, 55, "ms");
  const heart = [[51, 63, 57], [54, 66, 61], [65, 131, 102], [58, 100, 71], [60, 86, 76], [61, 81, 70], [63, 90, 73], [64, 83, 72]];
  heart.forEach((values, index) => values.forEach((value, i) => {
    const time = 6 + index + i * 0.18;
    add(metric.heart, time, time, value, "count/min");
  }));
  add(metric.resting, 0, 14.25, 1180, "kcal");
  add(metric.active, 6.3, 14.1, 660, "kcal");
  add(metric.steps, 6, 14, 8420, "count");
  add(metric.workout, 8, 8.7, "", "", "Preview Watch", { workoutActivityType: "HKWorkoutActivityTypeRunning", duration: "42", durationUnit: "min" });
  for (const [type, value, unit] of [[metric.intake, 1650, "kcal"], [metric.protein, 118, "g"], [metric.carbs, 184, "g"], [metric.fat, 48, "g"]] as const) {
    add(type, 12.75, 12.75, value, unit, "Preview Nutrition");
  }

  const events: Array<[string, number, BehaviorOccurrence["direction"], number]> = [
    ["Cold shower", 6.5, "build", 1.5], ["Morning run", 8, "build", 1.8],
    ["Social scroll", 11.3, "avoid", 1.5], ["Afternoon walk", 12.7, "build", 1.6],
  ];
  const occurrences = events.map(([habitName, hours, direction, intensity], i): BehaviorOccurrence => ({
    id: `preview-${i}`, habitId: `preview-${i}`, habitName, direction, intensity,
    occurredAt: at(hours), curve: { ...provisionalCurve, parameters: i === 3 ? {
      magnitude: 23, immediateMinutes: 75, delayMinutes: 8, delayedMinutes: 104, decay: 1.5,
    } : { ...provisionalCurve.parameters, immediateMinutes: 55, delayedMinutes: 230, magnitude: 15 } },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    offsetMinutes: 0 - new Date(start).getTimezoneOffset(), durationMinutes: i === 1 ? 42 : null,
  }));
  return { now, samples, occurrences };
}
