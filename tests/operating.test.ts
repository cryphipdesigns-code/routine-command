import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppState, BehaviorOccurrence, HabitDraft } from "../src/types";
import { TrackerStore } from "../src/state/store";
import { dayTimeline, curveEffect, delayedPeak, minute, operatingDay, provisionalCurve } from "../src/domain/operating";
import { todayKey } from "../src/domain/dates";

const parameters = { magnitude: 12, immediateMinutes: 20, delayMinutes: 10, delayedMinutes: 120, decay: 1.5 };
const build: HabitDraft = {
  name: "Cold shower", direction: "build", inputType: "boolean", unit: "",
  weekdays: [0, 1, 2, 3, 4, 5, 6], comparator: "checked", targetMin: null, targetMax: null,
  icon: "target", color: "#3164d8", optional: false,
};

function store() {
  let snapshot: AppState | null = null;
  return new TrackerStore({
    load: async () => snapshot,
    save: async state => { snapshot = state; },
    clear: async () => { snapshot = null; },
  });
}

afterEach(() => vi.useRealTimers());

describe("theoretical operating level", () => {
  it("preserves zero, signed direction, decay, and numerically equal buy-in and recovery areas", () => {
    expect(curveEffect(parameters, "build", -1)).toBe(0);
    expect(curveEffect(parameters, "build", 0)).toBe(-12);
    expect(curveEffect(parameters, "avoid", 0)).toBe(12);
    expect(curveEffect(parameters, "build", 29)).toBe(0);
    expect(curveEffect(parameters, "build", 30)).toBe(delayedPeak(parameters));
    expect(curveEffect(parameters, "avoid", 30)).toBe(-delayedPeak(parameters));
    expect(curveEffect(parameters, "build", 150)).toBe(0);
    let area = 0;
    for (let tick = 0; tick < 15_000; tick++) area += curveEffect(parameters, "build", (tick + 0.5) / 100) / 100;
    expect(area).toBeCloseTo(0, 4);
  });

  it("carries across midnight and projects only effects of timed occurrences", () => {
    const date = "2026-11-02";
    const { start } = dayTimeline(date);
    const event: BehaviorOccurrence = {
      id: "event", habitId: "habit", habitName: "Walk", direction: "build",
      timezone: "Etc/UTC", offsetMinutes: 0, intensity: 1, durationMinutes: null,
      occurredAt: new Date(start - 25 * minute).toISOString(), curve: { id: "first", parameters },
    };
    const future = { ...event, id: "future", occurredAt: new Date(start + 20 * minute).toISOString() };
    const now = start + 6 * minute;
    const day = operatingDay([event, future], date, now);
    expect(day.level).toBeGreaterThan(0);
    expect(day.events).toEqual([]);
    expect(day.points).toEqual(operatingDay([event], date, now).points);
    expect(operatingDay([], date, now).level).toBe(0);
  });

  it("preserves adherence and event versions through edits, corrections, repetition and restore", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 6, 2, 12));
    const tracker = store();
    await tracker.initialize();
    tracker.upsertHabit({ ...build, curve: parameters });
    const habit = tracker.snapshot.habits.at(-1)!;
    tracker.setBooleanLog(habit.id, todayKey(), true);
    const original = tracker.snapshot.occurrences![0]!;
    expect(original.curve.parameters).toEqual(parameters);
    expect(tracker.snapshot.logs[0]?.booleanValue).toBe(true);

    tracker.upsertHabit({ ...build, id: habit.id, curve: { ...parameters, magnitude: 18 } });
    const corrected = new Date(2026, 6, 1, 23, 50);
    expect(tracker.saveOccurrence("", corrected, 1.2, 15, original.id)).toBe(true);
    expect(tracker.saveOccurrence(habit.id, new Date(), 1, null)).toBe(true);
    expect(tracker.snapshot.occurrences!.map(event => event.curve.parameters.magnitude)).toEqual([12, 18]);
    expect(tracker.snapshot.occurrences![0]?.occurredAt).toBe(corrected.toISOString());
    const restored = store();
    expect(restored.importState(JSON.parse(JSON.stringify(tracker.snapshot)))).toBe(true);
    expect(restored.snapshot.logs[0]?.localDate).toBe(todayKey());
    expect(restored.snapshot.occurrences).toEqual(tracker.snapshot.occurrences);

    tracker.setBooleanLog(habit.id, todayKey(), true);
    expect(tracker.snapshot.logs).toHaveLength(0);
    expect(tracker.snapshot.occurrences).toHaveLength(1);
  });

  it("records Avoid slips, leaves successes and legacy timestamp-free logs out", async () => {
    const tracker = store();
    await tracker.initialize();
    tracker.upsertHabit({ ...build, direction: "avoid" });
    const { id } = tracker.snapshot.habits.at(-1)!;
    tracker.setBooleanLog(id, todayKey(), true);
    tracker.setBooleanLog(id, "2020-01-02", false);
    expect(tracker.snapshot.occurrences).toEqual([]);
    tracker.setBooleanLog(id, todayKey(), false);
    expect(tracker.snapshot.occurrences?.[0]).toMatchObject({ direction: "avoid", curve: provisionalCurve });
  });
});
