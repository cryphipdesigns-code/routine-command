import type { AppState } from "../types";
import { isRuleScheduled, ruleForDate } from "../domain/compliance";
import { formatDayHeading } from "../domain/dates";
import { escapeHtml, icon } from "../ui";
import { activeHabits } from "./shared";

export function exceptionScheduleText(state: AppState, habitId: string, localDate: string): string {
  const rule = ruleForDate(state.rules, habitId, localDate);
  if (!rule) return "This habit is not active on this date. Choose a date after it starts and before it is archived.";
  const scheduled = isRuleScheduled(rule, localDate);
  const plan = rule.direction === "avoid"
    ? scheduled ? "an Avoid day" : "an allowed day"
    : scheduled ? "scheduled" : "a rest day";
  return `${formatDayHeading(localDate)} · Normally ${plan}`;
}

export function renderExceptionModal(state: AppState, habitId: string, localDate: string): string {
  const habit = state.habits.find(item => item.id === habitId);
  const exception = state.exceptions.find((item) => item.habitId === habitId && item.localDate === localDate);
  return `
    <div class="modal-backdrop" data-action="close-modal"></div>
    <section class="modal-card exception-modal" role="dialog" aria-modal="true" aria-labelledby="exceptionModalTitle">
      <header><div><h2 id="exceptionModalTitle">Schedule changes</h2><p>${escapeHtml(habit?.name ?? "Habit")}</p></div><button class="icon-button" data-action="close-modal" aria-label="Close">${icon("close", 20)}</button></header>
      <form id="exceptionForm">
        <input type="hidden" name="habitId" value="${escapeHtml(habitId)}"/>
        <label class="field"><span>Exception date</span><input type="date" name="localDate" value="${localDate}" required /></label>
        <p class="version-note" id="exceptionSchedule">${escapeHtml(exceptionScheduleText(state, habitId, localDate))}</p>
        <label class="field"><span>Plan for this date</span><select name="applicable">
          <option value="normal" ${!exception ? "selected" : ""}>Use normal schedule</option>
          <option value="exempt" ${exception?.applicable === false ? "selected" : ""}>Exempt / allowed day</option>
          <option value="require" ${exception?.applicable === true ? "selected" : ""}>Apply habit on this day</option>
        </select></label>
        <label class="field"><span>Reason <small>Optional</small></span><input name="reason" value="${escapeHtml(exception?.reason ?? "")}" placeholder="Holiday, work party, conference…" maxlength="120" /></label>
        <div class="exception-swap" ${!exception ? "hidden" : ""}>
          <label class="exception-swap-toggle"><input type="checkbox" name="swap" /><span><strong>Swap with another day</strong><small>The other date gets the opposite setting.</small></span></label>
          <div class="field exception-swap-date" hidden><label for="exceptionSwapDate">Swap date</label><input id="exceptionSwapDate" type="date" name="swapDate" /></div>
        </div>
        <footer><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button type="submit" class="primary-button">Save schedule change</button></footer>
      </form>
    </section>
  `;
}

export function adjustableHabits(state: AppState, date: string) {
  return activeHabits(state).filter(habit => {
    const rule = ruleForDate(state.rules, habit.id, date);
    return rule && (isRuleScheduled(rule, date) || state.exceptions.some(item => item.habitId === habit.id && item.localDate === date));
  });
}

export function renderDayPlanModal(state: AppState, habitId: string, localDate: string): string {
  const habits = adjustableHabits(state, localDate);
  const habit = habits.find(item => item.id === habitId) ?? habits[0];
  const exception = state.exceptions.find(item => item.habitId === habit?.id && item.localDate === localDate);
  const excused = exception?.applicable === false;
  return `
    <div class="modal-backdrop" data-action="close-modal"></div>
    <section class="modal-card day-plan-modal" role="dialog" aria-modal="true" aria-labelledby="dayPlanTitle">
      <header><div><h2 id="dayPlanTitle">Adjust day plan</h2><p>${escapeHtml(formatDayHeading(localDate))}</p></div><button class="icon-button" data-action="close-modal" aria-label="Close">${icon("close", 20)}</button></header>
      ${habit ? `<form id="dayPlanForm">
        <label class="field"><span>Habit</span><select name="habitId">${habits.map(item => `<option value="${escapeHtml(item.id)}" ${item.id === habit.id ? "selected" : ""}>${escapeHtml(item.name)}${state.exceptions.some(entry => entry.habitId === item.id && entry.localDate === localDate && !entry.applicable) ? " (excused)" : ""}</option>`).join("")}</select></label>
        ${excused ? `<p class="field-hint">${escapeHtml(exception.reason || "This habit is excused for this date.")}</p>` : `<label class="field"><span>Reason <small>Optional</small></span><input name="reason" maxlength="120" placeholder="Travel, rest, or a change of plans"/></label><p class="field-hint">Excused check-ins are left out of adherence.</p>`}
        <footer><button type="button" class="secondary-button" data-action="close-modal">Cancel</button><button type="submit" class="primary-button">${excused ? "Restore schedule" : "Excuse for this day"}</button></footer>
      </form>` : `<p class="day-plan-empty">There are no scheduled or excused habits on this date.</p>`}
    </section>`;
}
