import { curveDuration, curveEffect, curveFields, dayTimeline, delayedPeak, operatingDay, operatingScale } from "../domain/operating";
import type { AppState, BehaviorOccurrence, CurveParameters, HabitDirection } from "../types";
import { escapeHtml, icon } from "../ui";
import { ruleForDate } from "../domain/compliance";
import { toDateKey } from "../domain/dates";

const digits = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1, signDisplay: "exceptZero" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const hourLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric" });

export const plot = { left: 38, right: 470, top: 12, bottom: 132, width: 480, height: 160 };
export const plotX = (fraction: number) => plot.left + (plot.right - plot.left) * fraction;
const baseline = (plot.top + plot.bottom) / 2;
const levelY = (value: number) => baseline - Math.max(-1, Math.min(1, value / operatingScale)) * (baseline - plot.top);
const round = (value: number) => value.toFixed(2);

export function dashboardTimeline(date: string, now: number, fullDay = false) {
  const day = dayTimeline(date);
  const start = new Date(day.start).setHours(6, 0, 0, 0);
  const end = new Date(day.start).setHours(18, 0, 0, 0);
  const daytime = !fullDay && now >= start && now < end;
  return daytime ? { start, end, daytime, fraction: (time: number) => (time - start) / (end - start) }
    : { ...day, daytime };
}

export function chartTicks(timeline: ReturnType<typeof dashboardTimeline>) {
  const { start, end, fraction, daytime } = timeline;
  const labels = (daytime ? [9, 12, 15] : [6, 12, 18]).map(hour => new Date(start).setHours(hour, 0, 0, 0));
  return [start, ...labels, end].map(time => {
    const anchor = time === start ? "start" : time === end ? "end" : "middle";
    return `<text x="${plotX(fraction(time))}" y="155" text-anchor="${anchor}">${escapeHtml(hourLabel.format(time))}</text>`;
  }).join("");
}

function levelGuides(workshop = false) {
  return [operatingScale, operatingScale / 2, 0, -operatingScale / 2, -operatingScale].map(value =>
    `<line class="${value === 0 ? "chart-zero" : "chart-grid-line"}" x1="${plot.left}" x2="${plot.right}" y1="${levelY(value)}" y2="${levelY(value)}" />
     ${value === 0 || (workshop && Math.abs(value) === operatingScale) ?
       `<text x="${plot.left - 8}" y="${levelY(value) + 4}" text-anchor="end">${value > 0 ? "+" : ""}${value}</text>` : ""}`).join("");
}

const coordinate = (fraction: number, value: number) => `${round(plotX(fraction))},${round(levelY(value))}`;

export function renderOperatingHero(state: AppState, now = Date.now(), preview = false, fullDay = false): string {
  const date = state.selectedDate;
  const timeline = dashboardTimeline(date, now, fullDay);
  const { start, end, fraction, daytime } = timeline;
  const { level, points, hasContributions } = operatingDay(state.occurrences ?? [], date, now);
  const hasNow = now >= start && now < end;
  const visible = points.filter(point => point.time >= start && point.time <= end);
  const elapsed = visible.filter(point => point.time <= now);
  const later = visible.filter(point => point.time >= now);
  const path = (items: typeof points) => items.map(point => coordinate(fraction(point.time), point.value)).join(" ");
  const legacy = !preview && state.logs.some(log => {
    if (log.localDate !== date || state.occurrences?.some(event => event.logId === log.id)) return false;
    const direction = ruleForDate(state.rules, log.habitId, date)?.direction ?? state.habits.find(habit => habit.id === log.habitId)?.direction;
    return log.booleanValue === (direction === "build") || (log.numericValue ?? 0) > 0;
  });
  const clipped = points.some(point => Math.abs(point.value) > operatingScale);
  return `
    <div class="operating-topline"><h2 id="operating-title">Operating level</h2></div>
    <div class="operating-reading"><strong data-operating-value>${level === null ? "—" : digits.format(Math.abs(level) < 0.05 ? 0 : level)}</strong>
      <div><span>Theoretical</span><small>${hasNow ? "Now" : now >= end ? "End of day" : "Upcoming day"}</small></div></div>
    <svg class="day-chart operating-chart" viewBox="0 0 ${plot.width} ${plot.height}" role="img" aria-label="Signed theoretical operating level with a zero baseline">
      ${levelGuides()}
      ${elapsed.length > 1 ? `<polygon class="operating-fill" points="${plot.left},${baseline} ${path(elapsed)} ${plotX(fraction(elapsed.at(-1)!.time))},${baseline}" />
        <polyline class="operating-line" points="${path(elapsed)}" />` : ""}
      ${hasNow && later.length > 1 ? `<polyline class="operating-line operating-projected" points="${path(later)}" />` : ""}
      ${hasNow ? `<line class="chart-now" x1="${plotX(fraction(now))}" x2="${plotX(fraction(now))}" y1="${plot.top}" y2="${plot.bottom}"/>
        <circle class="operating-dot" cx="${plotX(fraction(now))}" cy="${levelY(level ?? 0)}" r="4"/>` : ""}
      ${chartTicks(timeline)}
    </svg>
    <div class="operating-foot"><span>${legacy ? "Some check-ins have no occurrence time." : !hasContributions ? "No timed effects for this day." : clipped ? "Chart limits ±40. Value shows the full total." : ""}</span>
      ${hasNow && hasContributions ? '<span class="projected-key">Projected decay</span>' : ""}
      ${daytime || fullDay ? `<button data-action="toggle-chart-window">${daytime ? "Full day" : "6 AM–6 PM"}</button>` : ""}</div>`;
}

export function renderOccurrences(state: AppState, now: number, preview: boolean): string {
  const { events } = operatingDay(state.occurrences ?? [], state.selectedDate, now);
  return `
    <section class="command-panel behavior-timeline" aria-labelledby="occur-title">
      <header><h2 id="occur-title">Recorded behaviors</h2></header>
      ${events.length ? `<ol>${events.map(event => `
        <li><time datetime="${escapeHtml(event.occurredAt)}">${escapeHtml(clock.format(new Date(event.occurredAt)))}</time>
          <strong>${escapeHtml(event.habitName)}</strong>
          <span class="behavior-kind ${event.direction}">${event.direction === "build" ? icon("check", 17) + '<span class="chart-sr-only">Build</span>' : "Avoid"}</span>
          ${preview ? "" : `<button class="icon-button" data-action="edit-occurrence" data-event-id="${escapeHtml(event.id)}" aria-label="Edit occurrence: ${escapeHtml(event.habitName)}">${icon("edit", 17)}</button>`}</li>`).join("")}</ol>`
        : '<p class="command-empty">Timed Build actions and Avoid occurrences appear here.</p>'}
    </section>`;
}

export function renderCurvePreview(parameters: CurveParameters, direction: HabitDirection): string {
  const duration = curveDuration(parameters);
  const horizon = Math.max(360, Math.ceil(duration / 60) * 60);
  const onset = parameters.immediateMinutes + parameters.delayMinutes;
  const samples = [...new Set([...Array.from({ length: 181 }, (_, n) => n * horizon / 180),
    parameters.immediateMinutes, Math.max(onset - 0.001, 0), onset, duration])].sort((a, b) => a - b);
  return `
    <svg class="day-chart" viewBox="0 0 ${plot.width} ${plot.height}" role="img" aria-label="Operating curve preview with equal opposing areas">
      ${levelGuides(true)}<polyline class="operating-line" points="${samples.map(t => coordinate(t / horizon, curveEffect(parameters, direction, t))).join(" ")}"/>
      <text x="${plot.left}" y="155">Occurrence</text><text x="${plot.right}" y="155" text-anchor="end">${horizon / 60}h</text>
    </svg>
    <p class="field-hint">Delayed peak ${delayedPeak(parameters).toFixed(1)} pts · ${duration} min total · equal opposing areas</p>`;
}

export function renderCurveEditor(parameters: CurveParameters, direction: HabitDirection, provisional: boolean): string {
  return `<details class="curve-editor" open>
    <summary>Operating-level curve <span>${provisional ? "Provisional" : "Custom"}</span></summary>
    <p class="field-hint">Adjust the shape for future occurrences. Earlier occurrences keep their original curve.</p>
    <div data-curve-preview>${renderCurvePreview(parameters, direction)}</div>
    <div class="curve-fields">${curveFields.map(({ key, label, min, max, step }) =>
      `<label class="field"><span>${label}</span><input name="${key}" type="number" min="${min}" max="${max}" step="${step}" value="${parameters[key]}" required /></label>`).join("")}</div>
  </details>`;
}

export function localTimestamp(time: Date): string {
  return `${toDateKey(time)}T${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
}

export function renderOccurrenceEditor(state: AppState, event?: BehaviorOccurrence): string {
  const now = new Date();
  const habits = state.habits.filter(habit => !habit.archivedAt);
  const date = state.selectedDate;
  const time = event ? localTimestamp(new Date(event.occurredAt)) : date === toDateKey(now) ? localTimestamp(now) : "";
  return `<div class="modal-backdrop" data-action="close-modal"></div>
    <section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="occurrence-title">
      <header><h2 id="occurrence-title">${event ? "Edit occurrence" : "Log a behavior"}</h2><button class="icon-button" data-action="close-modal" aria-label="Close">${icon("close", 20)}</button></header>
      <form id="occurrenceForm">
        ${event ? `<p><strong>${escapeHtml(event.habitName)}</strong></p>` :
          `<label class="field"><span>Behavior</span><select name="habitId" required><option value="">Choose a behavior</option>
          ${habits.map(habit => `<option value="${escapeHtml(habit.id)}">${escapeHtml(habit.name)} · ${(ruleForDate(state.rules, habit.id, date)?.direction ?? habit.direction) === "avoid" ? "Avoid occurrence" : "Build"}</option>`).join("")}</select></label>`}
        <label class="field"><span>Occurred at</span><input type="datetime-local" name="when" value="${time}" max="${localTimestamp(now)}" required /></label>
        <div class="curve-fields">
          <label class="field"><span>Intensity (1 = usual)</span><input type="number" min="0.1" max="3" step="0.1" name="intensity" value="${event?.intensity ?? 1}" required /></label>
          <label class="field"><span>Duration (min, optional)</span><input type="number" min="1" max="2880" name="duration" value="${event?.durationMinutes ?? ""}" /></label>
        </div>
        <p class="field-hint">Intensity scales the curve. Duration stays with the occurrence. Daily check-ins track adherence separately.</p>
        <footer>${event ? '<button type="button" class="danger-button" data-action="delete-occurrence">Delete occurrence</button>' : '<button type="button" class="secondary-button" data-action="close-modal">Cancel</button>'}
          <button type="submit" class="primary-button">Save occurrence</button></footer>
      </form>
    </section>`;
}
