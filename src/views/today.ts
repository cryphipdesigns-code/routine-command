import type { AppState, ExerciseDetails, Habit } from "../types";
import { evaluateHabitDay, ruleForDate, targetLabel } from "../domain/compliance";
import { formatDayHeading, isFuture, isToday, parseDateKey } from "../domain/dates";
import { momentumSummary } from "../domain/momentum";
import { dayProgress } from "../domain/day-progress";
import { formatSignalTime, timeSignalStatus } from "../domain/signals";
import { localHealthTime, workoutCalories, workoutName, type HealthDay, type HealthSample } from "../domain/health";
import { escapeHtml, formatPercent, icon } from "../ui";
import { activeHabits, emptyState, statusText } from "./shared";
import { renderTimeField, renderTimeReset } from "./time-fields";
import { dashboardPreview } from "../data/dashboard-preview";
import { renderHealthDay, renderPhysiology, renderShortcutPasteForm } from "./health";
import { dashboardTimeline, renderOccurrences, renderOperatingHero } from "./operating";

export function renderToday(state: AppState, preview = false, fullDay = false, health?: HealthDay, manual = state): string {
  const habits = activeHabits(state);
  const evaluations = habits.map((habit) => ({
    habit,
    evaluation: evaluateHabitDay({
      habit,
      rules: state.rules,
      logs: state.logs,
      exceptions: state.exceptions,
      localDate: state.selectedDate,
    }),
  }));
  const scheduled = evaluations.filter((item) => item.evaluation.applicable);
  const resting = evaluations.filter((item) => !item.evaluation.applicable);
  const exempt = resting.filter(({ habit, evaluation }) => evaluation.rule && state.exceptions.some(
    (item) => item.habitId === habit.id && item.localDate === state.selectedDate && !item.applicable,
  ));
  const normalResting = resting.filter((item) => !exempt.includes(item));
  const day = dayProgress(state, state.selectedDate);
  const progress = day.total ? day.completed / day.total : 0;
  const secured = day.secured && !isFuture(state.selectedDate);
  const progressTitle = secured ? "Day secured"
    : !day.total ? "No required habits today"
    : day.buildRemaining ? `${day.buildRemaining} Build ${day.buildRemaining === 1 ? "action" : "actions"} left`
    : day.buildTotal ? "Actions complete" : "Protect your day";
  const progressCopy = secured ? "Ring closed. Boxes checked. A day well done."
    : day.avoidUnconfirmed ? `${day.avoidUnconfirmed} Avoid ${day.avoidUnconfirmed === 1 ? "habit to confirm" : "habits to confirm"} at day’s end. Not counted in your action badge.`
    : day.avoidOffTarget ? "Avoid result recorded honestly. A slip is not a secured day; the next choice still counts."
    : scheduled.length ? "Optional habits and Daily Signals never block a secured day." : "No habits are scheduled for this day.";
  const example = preview ? dashboardPreview(state.selectedDate) : null;
  const now = example?.now ?? Date.now();
  const displayed = example ? { ...state, occurrences: example.occurrences } : state;
  const range = dashboardTimeline(state.selectedDate, now, fullDay);

  return `
    <div class="view-stack today-view command-today">
     <div class="command-sheet">
      <header class="command-date-header">
        <h1>${isToday(state.selectedDate) ? "Today" : escapeHtml(new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(parseDateKey(state.selectedDate)))}</h1>
        ${preview ? '<span class="command-status">Simulated data</span>' : `<button class="command-status" data-action="health-header" data-health-header>${icon("refreshCw", 16)}<span data-health-status>Connect Apple Health</span></button>`}
      </header>
      ${preview ? "" : `<div data-health-sync-result>
        <p class="health-message" role="status"></p>
        <div data-health-sync-help hidden>${renderShortcutPasteForm()}</div>
      </div>`}
      <div class="command-shortcuts">
        <div class="command-date-controls" aria-label="Choose date">
          <button class="icon-button" data-action="shift-selected-date" data-amount="-1" aria-label="Previous day">${icon("chevronLeft", 15)}</button>
          <button class="date-toolbar-label" data-action="selected-date-today" aria-label="Jump to today"><strong class="chart-sr-only">${escapeHtml(formatDayHeading(state.selectedDate))}</strong><span aria-hidden="true">${escapeHtml(new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(parseDateKey(state.selectedDate)))}</span></button>
          <button class="icon-button" data-action="shift-selected-date" data-amount="1" aria-label="Next day">${icon("chevronRight", 15)}</button>
        </div>
        ${preview ? '<button class="command-text-button" data-action="toggle-preview">Exit preview</button>' : `<div class="command-actions">
          <button class="command-text-button" data-action="add-occurrence" ${habits.length && !isFuture(state.selectedDate) ? "" : "disabled"}>${icon("plus", 15)} Log behavior</button>
          <button class="command-text-button" data-action="jump-checklist">Check in</button>
        </div>`}
      </div>
      <section class="physiology-panel" ${preview ? "" : "data-physiology-panel"} aria-labelledby="physiology-title">${renderPhysiology(example?.samples ?? [], state.selectedDate, now)}</section>
      <section class="operating-hero" data-operating-hero data-daytime="${range.daytime}" aria-labelledby="operating-title">${renderOperatingHero(displayed, now, preview, fullDay)}</section>
      <div class="command-health" ${preview ? "" : "data-health-panel"}>${renderHealthDay(example?.samples ?? [], state.selectedDate, now, fullDay)}</div>
      ${renderOccurrences(displayed, now, preview)}
      <footer class="command-motto"><strong>Earn the lift. Don’t borrow the high.</strong>
      ${preview ? "<p>Illustrative preview · Simulated data</p>" : '<button class="command-text-button" data-action="toggle-preview">Preview</button>'}</footer>
     </div>
      ${preview ? "</div>" : `

      <section class="daily-progress surface ${secured ? "is-secured" : ""}" aria-labelledby="dayProgressTitle">
        <div class="progress-ring" style="--progress: ${Math.round(progress * 360)}deg" role="progressbar" aria-label="Required habits confirmed" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}">
          <div><strong>${day.completed}</strong><span>of ${day.total}</span></div>
        </div>
        <div class="daily-progress-copy">
          <p class="eyebrow">${secured ? `${icon("shield", 14)} Command complete` : "Daily progress"}</p>
          <h2 id="dayProgressTitle" tabindex="-1">${progressTitle}</h2>
          <p class="day-progress-message">${progressCopy}</p>
          <div class="day-progress-tallies">
            ${day.buildTotal ? `<span class="${day.buildRemaining ? "" : "is-done"}">${icon(day.buildRemaining ? "plus" : "check", 14)} ${day.buildCompleted}/${day.buildTotal} Build done</span>` : ""}
            ${day.avoidTotal ? `<span class="${day.avoidCompleted === day.avoidTotal ? "is-done" : ""}">${icon("shield", 14)} ${day.avoidCompleted}/${day.avoidTotal} Avoid held</span>` : ""}
          </div>
          ${secured ? `<button class="day-receipt-button" data-action="day-receipt">View day receipt ${icon("chevronRight", 15)}</button>`
            : !day.buildRemaining && day.avoidUnconfirmed && !isFuture(state.selectedDate) ? `<button class="day-receipt-button" data-action="review-avoid">Review Avoid check-in ${icon("chevronRight", 15)}</button>` : ""}
        </div>
      </section>

      <section class="section-block" id="scheduled-checklist">
        <div class="section-heading">
          <div><p class="eyebrow">Daily check-ins</p><h2 id="scheduled-title" tabindex="-1">Scheduled today</h2></div>
          <span class="section-count">${scheduled.length}</span>
        </div>
        <div class="habit-checklist">
          ${
            scheduled.length
              ? renderTodayHabitGroups(state, scheduled, health?.workouts ?? [])
              : emptyState("A clear day", "Nothing is scheduled. Rest is part of a sustainable plan.")
          }
        </div>
      </section>

      ${exempt.length ? `<section class="section-block exempt-panel"><div class="section-heading"><div><p class="eyebrow">Adjusted plan</p><h2>Exempt / allowed today</h2></div><span class="section-count">${exempt.length}</span></div><div class="exempt-list">${exempt.map(({ habit, evaluation }) => {
        const exception = state.exceptions.find((item) => item.habitId === habit.id && item.localDate === state.selectedDate)!;
        return `<article class="exempt-habit" data-exempt-habit-id="${habit.id}"><div><strong>${escapeHtml(habit.name)}</strong><small>${evaluation.rule?.direction === "avoid" ? "Allowed day" : "Exempt day"}${exception.reason ? ` · ${escapeHtml(exception.reason)}` : ""} · Not scored</small></div><button class="secondary-button small" data-action="day-exception" data-habit-id="${habit.id}" aria-label="Edit exception: ${escapeHtml(habit.name)}">Edit</button></article>`;
      }).join("")}</div></section>` : ""}

      ${isToday(state.selectedDate) ? renderMomentum(state) : ""}

      ${renderSignals(state, manual.checkins.find(item => item.localDate === state.selectedDate))}

      ${
        normalResting.length
          ? `<details class="surface resting-panel">
              <summary><span>${icon("moon", 18)} Not scheduled</span><span>${normalResting.length}</span></summary>
              <div class="resting-list">${normalResting
                .map(({ habit }) => `<button data-action="day-exception" data-habit-id="${habit.id}" aria-label="Day exception: ${escapeHtml(habit.name)}">${escapeHtml(habit.name)}</button>`)
                .join("")}</div>
            </details>`
          : ""
      }

      ${habits.length ? `<footer class="today-plan-footer">
        <button class="secondary-button" data-action="day-exception">${icon("today", 18)} Exceptions</button>
      </footer>` : ""}
    </div>`}
  `;
}

function renderTodayHabitGroups(
  state: AppState,
  items: Array<{ habit: Habit; evaluation: { status: string } }>,
  workouts: HealthSample[],
): string {
  return (["build", "avoid"] as const)
    .map((direction) => {
      const directionItems = items.filter((item) => (ruleForDate(state.rules, item.habit.id, state.selectedDate)?.direction ?? item.habit.direction) === direction);
      if (!directionItems.length) return "";
      const required = directionItems.filter((item) => !item.habit.optional);
      const optional = directionItems.filter((item) => item.habit.optional);
      return `
        <div class="habit-group" data-habit-group="${direction}">
          <div class="habit-group-heading" ${direction === "avoid" ? 'id="avoidCheckinHeading" tabindex="-1"' : ""}>
            <span>${icon(direction === "build" ? "plus" : "shield", 16)} ${direction === "build" ? "Build" : "Avoid"}</span>
            <small>${directionItems.length}</small>
          </div>
          ${direction === "avoid" ? '<p class="avoid-checkin-note">Confirm at day’s end. These protect the day, but do not add to your action badge.</p>' : ""}
          ${required.map(({ habit, evaluation }) => renderHabitCheck(state, habit, evaluation.status, workouts)).join("")}
          ${
            optional.length
              ? `<div class="habit-subgroup-label"><span>Optional</span></div>${optional
                  .map(({ habit, evaluation }) => renderHabitCheck(state, habit, evaluation.status, workouts))
                  .join("")}`
              : ""
          }
        </div>
      `;
    })
    .join("");
}

function renderHabitCheck(state: AppState, habit: Habit, status: string, workouts: HealthSample[]): string {
  const evaluation = evaluateHabitDay({
    habit,
    rules: state.rules,
    logs: state.logs,
    exceptions: state.exceptions,
    localDate: state.selectedDate,
  });
  const rule = ruleForDate(state.rules, habit.id, state.selectedDate);
  if (!rule) return "";
  const disabled = isFuture(state.selectedDate);
  const isComplete = status === "success";
  const numericValue = evaluation.log?.numericValue;
  const exerciseDetails = evaluation.log?.exerciseDetails ?? null;
  const supportsExerciseDetails = habit.id === "habit-exercise";
  const fromHealth = evaluation.log?.source === "apple-health" && isComplete;
  const isAvoid = rule.direction === "avoid";
  const isSlip = evaluation.log?.booleanValue === false;
  const exception = state.exceptions.find((item) => item.habitId === habit.id && item.localDate === state.selectedDate);

  return `
    <article class="habit-check habit-status-${status}" data-habit-card-id="${habit.id}" style="--habit-color: ${habit.color}">
      <div class="habit-symbol">${icon(habit.icon, 21)}</div>
      <div class="habit-check-copy">
        <div class="habit-name-line"><h3>${escapeHtml(habit.name)}</h3>${isAvoid ? '<span class="direction-badge">Avoid</span>' : ""}${habit.optional ? '<span class="optional-badge">Optional</span>' : ""}</div>
        <p>${escapeHtml(targetLabel(habit, rule))}</p>
        <div class="habit-day-meta"><span class="habit-state-label">${escapeHtml(fromHealth ? "Done via Apple Health" : !isAvoid && rule.inputType === "boolean" && isSlip ? "Skipped" : habitStatusText(isAvoid, status))}</span><button class="day-plan-button ${exception ? "has-exception" : ""}" data-action="day-exception" data-habit-id="${habit.id}" aria-label="Day exception: ${escapeHtml(habit.name)}">${exception ? `Added to this day${exception.reason ? ` · ${escapeHtml(exception.reason)}` : ""}` : "Day exception"}</button>${!isAvoid && rule.inputType === "boolean" && (!isComplete || fromHealth) ? `<button class="day-plan-button skip-plan-button" data-action="set-boolean" data-value="false" data-habit-id="${habit.id}" aria-label="${isSlip ? "Undo skip" : "Skip today"}: ${escapeHtml(habit.name)}" ${disabled ? "disabled" : ""}>${isSlip ? "Undo skip" : "Skip today"}</button>` : ""}</div>
      </div>
      ${
        rule.inputType === "boolean"
          ? isAvoid
            ? `<div class="avoid-actions" role="group" aria-label="${escapeHtml(habit.name)} result">
                <button
                  class="completion-button avoid-success ${isComplete ? "is-complete" : ""}"
                  data-action="set-boolean"
                  data-value="true"
                  data-habit-id="${habit.id}"
                  aria-label="${isComplete ? "Undo stayed clear" : "Stayed clear"}: ${escapeHtml(habit.name)}"
                  aria-pressed="${isComplete}"
                  ${disabled ? "disabled" : ""}
                >${icon("check", 22)}</button>
                <button
                  class="slip-button ${isSlip ? "is-slip" : ""}"
                  data-action="set-boolean"
                  data-value="false"
                  data-habit-id="${habit.id}"
                  aria-label="${isSlip ? "Undo slip" : "Log slip"}: ${escapeHtml(habit.name)}"
                  aria-pressed="${isSlip}"
                  ${disabled ? "disabled" : ""}
                >${icon("close", 22)}</button>
              </div>`
            : `<button
                class="completion-button ${isComplete ? "is-complete" : ""}"
                data-action="set-boolean"
                data-value="true"
                data-habit-id="${habit.id}"
                aria-label="${fromHealth ? `Completed from Apple Health: ${escapeHtml(habit.name)}` : `${isComplete ? "Undo" : "Complete"} ${escapeHtml(habit.name)}`}"
                aria-pressed="${isComplete}"
                ${disabled || fromHealth ? "disabled" : ""}
              >${icon("check", 24)}</button>`
          : `<label class="number-entry">
              <span class="sr-only">${escapeHtml(habit.name)} value</span>
              <input
                inputmode="decimal"
                type="number"
                step="any"
                min="0"
                data-numeric-log="${habit.id}"
                value="${numericValue === null || numericValue === undefined ? "" : numericValue}"
                placeholder="—"
                ${disabled ? "disabled" : ""}
              />
              <span>${escapeHtml(rule.unit)}</span>
            </label>`
      }
      ${supportsExerciseDetails ? renderExerciseDetails(habit, exerciseDetails, disabled, state.selectedDate, workouts) : ""}
    </article>
  `;
}

function renderMomentum(state: AppState): string {
  const momentum = momentumSummary(state);
  const reward = state.settings.personalReward.trim();
  return `
    <section class="momentum-card surface">
      <div class="momentum-copy">
        <p class="eyebrow">Seven-day momentum</p>
        <div class="rank-line"><h2>${escapeHtml(momentum.rank)}</h2><span>Command rank</span></div>
        <p>${momentum.adherence === null ? "Complete a few check-ins to establish your rhythm." : `${formatPercent(momentum.adherence)} adherence · ${momentum.securedDays} secured ${momentum.securedDays === 1 ? "day" : "days"}`}</p>
      </div>
      <div class="momentum-trail" aria-label="Seven-day momentum">
        ${momentum.days
          .map((day) => {
            const label = new Intl.DateTimeFormat(undefined, { weekday: "narrow" }).format(parseDateKey(day.localDate));
            return `<span class="momentum-day ${day.tone}" title="${day.tone}"><i>${day.tone === "secured" ? icon("check", 14) : ""}</i><small>${label}</small></span>`;
          })
          .join("")}
      </div>
      ${
        reward
          ? `<div class="reward-vault ${momentum.rewardUnlocked ? "unlocked" : ""}">
              <span>${icon(momentum.rewardUnlocked ? "sparkles" : "target", 18)}</span>
              <div><strong>${momentum.rewardUnlocked ? "Reward unlocked" : "Reward vault"}</strong><small>${escapeHtml(reward)} · ${Math.round(state.settings.rewardTarget * 100)}% target</small></div>
            </div>`
          : ""
      }
    </section>
  `;
}

function habitStatusText(isAvoid: boolean, status: string): string {
  if (!isAvoid) return statusText(status);
  const values: Record<string, string> = {
    success: "Stayed clear",
    "off-target": "Slip logged",
    missed: "Not confirmed",
    pending: "Still open",
    upcoming: "Upcoming",
    "not-scheduled": "Not scheduled",
  };
  return values[status] ?? status;
}

function renderExerciseDetails(
  habit: Habit,
  details: ExerciseDetails | null,
  disabled: boolean,
  localDate: string,
  workouts: HealthSample[],
): string {
  const types = ["", "Strength", "Run", "Walk", "Cycle", "HIIT", "Sports", "Mobility", "Other"];
  const summary = [
    details?.activityType,
    details?.durationMinutes !== null && details?.durationMinutes !== undefined
      ? `${details.durationMinutes} min`
      : "",
    details?.caloriesBurned !== null && details?.caloriesBurned !== undefined
      ? `${details.caloriesBurned} kcal`
      : "",
    details?.timeOfDay,
  ]
    .filter(Boolean)
    .join(" · ");
  const field = (name: keyof ExerciseDetails) =>
    `data-exercise-detail="${name}" data-habit-id="${habit.id}" ${disabled ? "disabled" : ""}`;

  return `
    <details class="exercise-details" data-exercise-details="${habit.id}">
      <summary>
        <span>${icon("activity", 17)} <strong>Workout details</strong></span>
        <span>${workouts.length ? `${workouts.length} from Apple Health` : summary ? escapeHtml(summary) : "Optional"}</span>
      </summary>
      ${workouts.length ? `<ul class="health-intake-list">${workouts.map(workout => {
        const calories = workoutCalories(workout);
        const info = [formatSignalTime(localHealthTime(workout.start)), workout.value === null ? "" : `${Math.round(workout.value)} min`, calories === null ? "Workout calories unavailable" : `${Math.round(calories)} kcal`];
        return `<li><strong>${escapeHtml(workoutName(workout))}</strong><span>${escapeHtml(info.filter(Boolean).join(" · "))}</span></li>`;
      }).join("")}</ul>` : ""}
      <div class="exercise-detail-grid">
        <label class="field"><span>Type</span><select ${field("activityType")}>
          ${types.map((type) => `<option value="${type}" ${details?.activityType === type ? "selected" : ""}>${type || "Choose type"}</option>`).join("")}
        </select></label>
        <label class="field"><span>Duration</span><span class="exercise-number"><input type="number" inputmode="numeric" min="0" step="1" value="${details?.durationMinutes ?? ""}" placeholder="0" ${field("durationMinutes")} /><small>min</small></span></label>
        <label class="field"><span>Calories burned</span><span class="exercise-number"><input type="number" inputmode="numeric" min="0" step="1" value="${details?.caloriesBurned ?? ""}" placeholder="0" ${field("caloriesBurned")} /><small>kcal</small></span></label>
        ${renderTimeField({ id: `exercise-time-${habit.id}`, label: "Time of day", value: details?.timeOfDay ?? null, attributes: `${field("timeOfDay")} data-time-date="${escapeHtml(localDate)}"` })}
      </div>
    </details>
  `;
}

function renderSignals(state: AppState, manual?: AppState["checkins"][number]): string {
  const checkin = state.checkins.find((item) => item.localDate === state.selectedDate);
  const targets = state.settings.signalTargets;
  return `
    <section class="section-block daily-checkin daily-signals">
      <div class="section-heading">
        <div><p class="eyebrow">Daily signals</p><h2>Observe the pattern</h2></div>
        <span class="status-pill automatic">Not scored</span>
      </div>
      <p class="signal-intro">Record what happened when it is useful. Missing data never counts against the day.</p>
      <div class="signal-entry-grid">
        ${renderTimeSignal(
          "wakeTime",
          "Wake time",
          "Today",
          "sun",
          checkin?.wakeTime ?? null,
          targets.wakeTimeLatest,
          state.selectedDate,
          manual?.wakeTime == null && checkin?.wakeTime != null,
        )}
        ${renderTimeSignal(
          "bedTime",
          "Bedtime",
          "Last night",
          "moon",
          checkin?.bedTime ?? null,
          targets.bedTimeLatest,
          state.selectedDate,
          manual?.bedTime == null && checkin?.bedTime != null,
        )}
        ${renderCaloriesSignal(checkin?.calories ?? null, targets.caloriesMax, manual?.calories == null && checkin?.calories != null)}
      </div>
      <div class="checkin-grid signal-rating-grid">
        ${renderScale("Mood", "mood", checkin?.mood ?? null)}
        ${renderScale("Productivity", "productivity", checkin?.productivity ?? null)}
        ${state.settings.showEnergy ? renderScale("Energy", "energy", checkin?.energy ?? null) : ""}
      </div>
      <label class="note-field">
        <span>One-line note <small>optional</small></span>
        <textarea data-checkin-note rows="2" maxlength="240" placeholder="What shaped the day?">${escapeHtml(checkin?.note ?? "")}</textarea>
      </label>
    </section>
  `;
}

function renderTimeSignal(
  field: "wakeTime" | "bedTime",
  label: string,
  context: string,
  iconName: string,
  value: string | null,
  target: string | null,
  localDate: string,
  fromHealth = false,
): string {
  const status = timeSignalStatus(field, value, target);
  return `<div class="signal-entry-card time-control-field">
    <div class="time-field-heading"><span class="signal-entry-heading"><i class="time-icon ${field === "wakeTime" ? "wake" : "bed"}">${icon(iconName, 18)}</i><span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(fromHealth ? "Apple Health" : context)}</small></span></span>${fromHealth ? "" : renderTimeReset(label)}</div>
    <input type="time" data-checkin-time="${field}" data-time-date="${escapeHtml(localDate)}" ${fromHealth ? `data-health-value="${escapeHtml(value ?? "")}"` : ""} value="${escapeHtml(value ?? "")}" aria-label="${escapeHtml(label)}" />
    <span class="signal-entry-meta"><em class="signal-reading-status ${status.tone}">${status.label}</em><small>${target ? `Target by ${escapeHtml(formatSignalTime(target))}` : "No target"}</small></span>
  </div>`;
}

function renderCaloriesSignal(value: number | null, target: number | null, fromHealth = false): string {
  const status = value === null
    ? { tone: "empty", label: "Not recorded" }
    : target === null
      ? { tone: "recorded", label: "Recorded" }
      : value <= target
        ? { tone: "in-range", label: "In range" }
        : { tone: "outside", label: "Above target" };
  return `<label class="signal-entry-card">
    <span class="signal-entry-heading"><i class="time-icon calories">${icon("apple", 18)}</i><span><strong>Calories</strong><small>${fromHealth ? "Apple Health" : "Daily total"}</small></span></span>
    <span class="signal-number-input"><input type="number" inputmode="numeric" min="0" step="1" data-checkin-calories value="${value ?? ""}" aria-label="Calories consumed" placeholder="—"/><small>kcal</small></span>
    <span class="signal-entry-meta"><em class="signal-reading-status ${status.tone}">${status.label}</em><small>${target === null ? "No target" : `Target ≤ ${new Intl.NumberFormat().format(target)}`}</small></span>
  </label>`;
}

function renderScale(label: string, metric: string, value: number | null): string {
  const words = ["Low", "Rough", "Okay", "Good", "Great"];
  return `
    <div class="rating-row">
      <div class="rating-label"><strong>${label}</strong><span>${value ? words[value - 1] : "Not recorded"}</span></div>
      <div class="rating-scale" role="group" aria-label="${label} rating">
        ${[1, 2, 3, 4, 5]
          .map(
            (score) => `<button
              class="rating-button ${value === score ? "selected" : ""}"
              data-action="set-checkin"
              data-metric="${metric}"
              data-value="${score}"
              aria-pressed="${value === score}"
            >${score}</button>`,
          )
          .join("")}
      </div>
    </div>
  `;
}
