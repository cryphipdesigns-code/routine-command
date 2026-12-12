import type { BehaviorOccurrence, CurveParameters, CurveVersion, HabitDirection } from "../types";
import { addDays, parseDateKey } from "./dates";

export const minute = 60_000;
export const hour = 60 * minute;
export const operatingScale = 40;

export const provisionalCurve: CurveVersion = {
  id: "provisional-v1",
  parameters: { magnitude: 12, immediateMinutes: 35, delayMinutes: 15, delayedMinutes: 300, decay: 1.5 },
};

export const curveFields = [
  { key: "magnitude", label: "Immediate magnitude", min: 1, max: 40, step: 1 },
  { key: "immediateMinutes", label: "Immediate phase (min)", min: 5, max: 720, step: 1 },
  { key: "delayMinutes", label: "Gap before delayed phase (min)", min: 0, max: 1440, step: 1 },
  { key: "delayedMinutes", label: "Delayed phase (min)", min: 15, max: 2880, step: 1 },
  { key: "decay", label: "Decay exponent", min: 0.5, max: 4, step: 0.1 },
] as const;

export function validCurve(value: unknown): value is CurveParameters {
  if (!value || typeof value !== "object") return false;
  const parameters = value as CurveParameters;
  return curveFields.every(({ key, min, max }) => Number.isFinite(parameters[key]) && parameters[key] >= min && parameters[key] <= max)
    && delayedPeak(parameters) <= operatingScale;
}

export function validCurveVersion(value: CurveVersion | undefined): value is CurveVersion {
  return Boolean(value && typeof value.id === "string" && validCurve(value.parameters));
}

export function delayedPeak(parameters: CurveParameters): number {
  // Both lobes integrate to peak × duration / (decay + 1).
  return parameters.magnitude * parameters.immediateMinutes / parameters.delayedMinutes;
}

export function curveEffect(parameters: CurveParameters, direction: HabitDirection, elapsedMinutes: number): number {
  if (elapsedMinutes < 0) return 0;
  const sign = direction === "build" ? -1 : 1;
  if (elapsedMinutes < parameters.immediateMinutes) {
    return sign * parameters.magnitude * (1 - elapsedMinutes / parameters.immediateMinutes) ** parameters.decay;
  }
  const delayedElapsed = elapsedMinutes - parameters.immediateMinutes - parameters.delayMinutes;
  if (delayedElapsed < 0 || delayedElapsed >= parameters.delayedMinutes) return 0;
  return -sign * delayedPeak(parameters) * (1 - delayedElapsed / parameters.delayedMinutes) ** parameters.decay;
}

export function curveDuration(parameters: CurveParameters): number {
  return parameters.immediateMinutes + parameters.delayMinutes + parameters.delayedMinutes;
}

export function dayTimeline(date: string) {
  const start = parseDateKey(date).setHours(0, 0, 0, 0);
  const end = parseDateKey(addDays(date, 1)).setHours(0, 0, 0, 0);
  return { start, end, fraction: (time: number) => (time - start) / (end - start) };
}

export function operatingDay(occurrences: BehaviorOccurrence[], date: string, now: number) {
  const { start, end } = dayTimeline(date);
  const elapsedEnd = Math.min(now, end);
  const contributions = occurrences.flatMap(event => {
    const time = Date.parse(event.occurredAt);
    const parameters = event.curve.parameters;
    const expires = time + curveDuration(parameters) * minute;
    return time <= now && time < end && expires > start
      ? [{ time, event, parameters, expires }] : [];
  });
  const levelAt = (time: number) => contributions.reduce((sum, item) => sum +
    item.event.intensity * curveEffect(item.parameters, item.event.direction, (time - item.time) / minute), 0);
  const chartTimes = new Set([start, end, Math.max(start, elapsedEnd)]);
  for (let time = start + 5 * minute; time < end; time += 5 * minute) chartTimes.add(time);
  for (const { time, parameters } of contributions) {
    for (const edge of [time, time + (parameters.immediateMinutes + parameters.delayMinutes) * minute]) {
      if (edge > start && edge < end) {
        chartTimes.add(edge - 1);
        chartTimes.add(edge);
      }
    }
  }
  const points = [...chartTimes].sort((a, b) => a - b).map(time => ({ time, value: levelAt(time) }));
  return {
    level: elapsedEnd >= start ? levelAt(elapsedEnd) : null,
    points,
    events: occurrences.filter(event => {
      const time = Date.parse(event.occurredAt);
      return time >= start && time < end && time <= now;
    }).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)),
    hasContributions: contributions.length > 0,
  };
}

export function normalizeOccurrences(candidate: AppStateOccurrences): BehaviorOccurrence[] {
  if (!Array.isArray(candidate)) return [];
  const seen = new Set<string>();
  return candidate.filter(event => {
    if (!event || typeof event.id !== "string" || seen.has(event.id) ||
      typeof event.habitId !== "string" || typeof event.habitName !== "string" ||
      (event.direction !== "build" && event.direction !== "avoid") ||
      typeof event.occurredAt !== "string" || !Number.isFinite(Date.parse(event.occurredAt)) ||
      typeof event.timezone !== "string" || !Number.isFinite(event.offsetMinutes) ||
      !Number.isFinite(event.intensity) || event.intensity < 0.1 || event.intensity > 3 ||
      (event.durationMinutes !== null && (!Number.isFinite(event.durationMinutes) || event.durationMinutes < 1 || event.durationMinutes > 2880)) ||
      !validCurveVersion(event.curve)) return false;
    seen.add(event.id);
    return true;
  });
}

type AppStateOccurrences = BehaviorOccurrence[] | undefined;
