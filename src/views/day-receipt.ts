import type { AppState } from "../types";
import { dayProgress } from "../domain/day-progress";
import { formatDayHeading } from "../domain/dates";
import { escapeHtml, icon } from "../ui";

export function renderDayReceipt(state: AppState): string {
  const day = dayProgress(state, state.selectedDate);
  return `<div class="day-secured-backdrop" data-action="dismiss-day-receipt"></div>
    <section class="celebration day-secured-celebration" role="dialog" aria-modal="true" aria-labelledby="daySecuredTitle">
      <h2 id="daySecuredTitle">Day recap</h2>
      <p class="day-secured-date">${escapeHtml(formatDayHeading(state.selectedDate))}</p>
      <div class="day-receipt-checks">
        ${day.buildTotal ? `<div>${icon("check", 18)}<span>Habits done</span><strong>${day.buildCompleted}/${day.buildTotal}</strong></div>` : ""}
        ${day.avoidTotal ? `<div>${icon("shield", 18)}<span>Avoids held</span><strong>${day.avoidCompleted}/${day.avoidTotal}</strong></div>` : ""}
        ${day.optionalCompleted ? `<div>${icon("plus", 18)}<span>Optional completed</span><strong>${day.optionalCompleted}</strong></div>` : ""}
      </div>
      <button class="primary-button wide" data-action="dismiss-day-receipt">Done</button>
    </section>`;
}
