import type { AppState, DailyCheckin, HabitLog } from "../types";
import { evaluateHabitDay } from "./compliance";
import { localHealthTime, type HealthDay } from "./health";

// Health-derived values are a local view of the imported data. Only manual
// entries go into the shared app state, and a manual value takes precedence.
export function withHealthCheckins(state: AppState, days: ReadonlyMap<string, HealthDay>): AppState {
  if (!days.size) return state;
  const checkins = new Map(state.checkins.map(entry => [entry.localDate, entry]));
  const logs = [...state.logs];
  const exercise = state.habits.find(habit => habit.id === "habit-exercise" && !habit.archivedAt);
  for (const [localDate, day] of days) {
    const wakeTime = localHealthTime(day.wakeTime);
    const bedTime = localHealthTime(day.sleepStart);
    if (wakeTime !== null || bedTime !== null || day.intake !== null) {
      const manual = checkins.get(localDate);
      checkins.set(localDate, {
        id: manual?.id ?? `health:${localDate}`, localDate,
        mood: manual?.mood ?? null, productivity: manual?.productivity ?? null, energy: manual?.energy ?? null,
        note: manual?.note ?? "", updatedAt: manual?.updatedAt ?? "",
        wakeTime: manual?.wakeTime ?? wakeTime, bedTime: manual?.bedTime ?? bedTime,
        calories: manual?.calories ?? (day.intake === null ? null : Math.round(day.intake)),
      } satisfies DailyCheckin);
    }
    if (!exercise || !day.workouts.length) continue;
    const { applicable, rule, log } = evaluateHabitDay({ ...state, habit: exercise, localDate });
    if (!applicable || rule?.direction !== "build" || rule.inputType !== "boolean" || log?.booleanValue != null) continue;
    const recorded: HabitLog = {
      id: log?.id ?? `health:exercise:${localDate}`, habitId: exercise.id, localDate,
      booleanValue: true, numericValue: null, source: "apple-health", note: log?.note ?? "",
      exerciseDetails: log?.exerciseDetails, updatedAt: log?.updatedAt ?? "",
    };
    const index = log ? logs.indexOf(log) : -1;
    if (index >= 0) logs[index] = recorded;
    else logs.push(recorded);
  }
  return { ...state, checkins: [...checkins.values()], logs };
}
