import type { AppState, ExerciseDetails, Habit } from "../types";
import { evaluateHabitDay, targetLabel } from "../domain/compliance";
import { formatDayHeading, isFuture, isToday, parseDateKey } from "../domain/dates";
import { dayProgress } from "../domain/day-progress";
import { formatSignalTime, timeSignalStatus } from "../domain/signals";
import { localHealthTime, workoutCalories, workoutName, type HealthDay, type HealthSample } from "../domain/health";
import { escapeHtml, icon } from "../ui";
import { activeHabits, emptyState } from "./shared";
import { renderTimeField, renderTimeReset } from "./time-fields";
import { renderShortcutPasteForm } from "./health";

export function renderToday(state: AppState, health?: HealthDay, manual = state): string {
  const date = state.selectedDate;
  const today = isToday(date);
  const future = isFuture(date);
  const habits = activeHabits(state);
  const scheduled = habits.map(habit => ({ habit, evaluation: evaluateHabitDay({ ...state, habit, localDate: date }) }))
    .filter(({ evaluation }) => evaluation.applicable);
  const builds = scheduled.filter(({ evaluation }) => evaluation.rule?.direction === "build");
  const avoids = scheduled.filter(({ evaluation }) => evaluation.rule?.direction === "avoid");
  const excused = habits.flatMap(habit => {
    const exception = state.exceptions.find(item => item.habitId === habit.id && item.localDate === date && !item.applicable);
    return exception ? [{ habit, exception }] : [];
  });
  const day = dayProgress(state, date);
  const secured = day.secured && !future;
  const avoidStatus = future ? "Scheduled" : day.avoidUnconfirmed ? `${day.avoidUnconfirmed} ${today ? "to confirm" : "unconfirmed"}`
    : day.avoidTotal ? `${day.avoidCompleted} held${day.avoidOffTarget ? ` · ${day.avoidOffTarget} missed` : ""}` : "Optional";
  const dayTitle = today ? "Today" : new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(parseDateKey(date));
  const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(parseDateKey(date));

  return `
    <div class="view-stack today-view command-today">
      <header class="checkin-header">
        <div class="command-date-header"><h1>${escapeHtml(dayTitle)}</h1></div>
        <div class="command-date-controls" aria-label="Choose date">
          <button class="icon-button" data-action="shift-selected-date" data-amount="-1" aria-label="Previous day">${icon("chevronLeft", 17)}</button>
          ${habits.length || !today ? `<details class="today-date-menu" data-today-disclosure="date-menu">
            <summary aria-label="Day options, ${escapeHtml(formatDayHeading(date))}">${escapeHtml(shortDate)} ${icon("chevronRight", 14)}</summary>
            <div class="today-date-menu-actions">
              ${habits.length ? `<button data-action="adjust-day-plan">${today ? "Adjust today’s plan" : "Adjust this day’s plan"}</button>` : ""}
              ${today ? "" : `<button data-action="selected-date-today">Jump to today</button>`}
            </div>
          </details>` : `<span>${escapeHtml(shortDate)}</span>`}
          <button class="icon-button" data-action="shift-selected-date" data-amount="1" aria-label="Next day">${icon("chevronRight", 17)}</button>
        </div>
      </header>
      <section class="today-progress ${secured ? "is-secured" : ""}" aria-label="Daily progress">
        <p id="dayProgressTitle" tabindex="-1" aria-live="polite">${secured ? `${icon("check", 17)} <strong>Day complete</strong>`
          : day.buildTotal ? `<strong>${day.buildCompleted} of ${day.buildTotal}</strong> habits done`
          : !day.avoidTotal ? "No required check-ins" : `${icon("shield", 17)} <strong>${day.avoidCompleted} of ${day.avoidTotal}</strong> held`}</p>
        ${secured ? `<button class="today-receipt-button" data-action="day-receipt">View recap ${icon("chevronRight", 15)}</button>` : ""}
      </section>

      ${avoids.length ? `<details class="today-avoids" data-today-disclosure="avoids" ${!builds.length ? "open" : ""}>
        <summary><span>${icon("shield", 17)} <strong>Avoids</strong></span><small>${avoidStatus}</small>${icon("chevronRight", 15)}</summary>
        <div class="habit-checklist" data-habit-group="avoid">${renderHabitChecks(state, avoids, health?.workouts ?? [])}</div>
      </details>` : ""}

      ${builds.length ? `<section class="today-checklist" aria-labelledby="scheduled-title" id="scheduled-checklist">
        <h2 id="scheduled-title">Habits</h2>
        <div class="habit-checklist" data-habit-group="build">${renderHabitChecks(state, builds, health?.workouts ?? [])}</div>
      </section>` : !avoids.length ? emptyState("A clear day", "You have no scheduled check-ins for this date.") : ""}

      ${excused.length ? `<details class="today-excused" data-today-disclosure="excused">
        <summary>Excused <span>${excused.length}</span></summary>
        <ul>${excused.map(({ habit, exception }) => `<li data-exempt-habit-id="${escapeHtml(habit.id)}"><strong>${escapeHtml(habit.name)}</strong>${exception.reason ? `<span>${escapeHtml(exception.reason)}</span>` : ""}</li>`).join("")}</ul>
      </details>` : ""}

      <details class="surface today-health" data-today-health>
        <summary><span>${icon("heart", 17)} Health &amp; daily signals</span><small>Optional</small></summary>
        <div class="today-health-content">
          <button class="command-status" data-action="health-header" data-health-header>${icon("refreshCw", 16)}<span data-health-status>Connect Apple Health</span></button>
          <div data-health-sync-result>
            <p class="health-message" role="status"></p>
            <div data-health-sync-help hidden>${renderShortcutPasteForm()}</div>
          </div>
          <div class="command-health" data-health-panel></div>
          ${renderSignals(state, manual.checkins.find(item => item.localDate === date))}
        </div>
      </details>
    </div>
  `;
}

type HabitCheck = { habit: Habit; evaluation: ReturnType<typeof evaluateHabitDay> };

function renderHabitChecks(state: AppState, items: HabitCheck[], workouts: HealthSample[]): string {
  const required = items.filter(({ habit }) => !habit.optional);
  const optional = items.filter(({ habit }) => habit.optional);
  const render = ({ habit, evaluation }: HabitCheck) => renderHabitCheck(state, habit, evaluation, workouts);
  return `${required.map(render).join("")}${optional.length ? `<details class="today-optional" data-today-disclosure="${items[0]?.evaluation.rule?.direction}-optional" ${required.length ? "" : "open"}>
    <summary>Optional <span>${optional.length}</span></summary>${optional.map(render).join("")}</details>` : ""}`;
}

function renderHabitCheck(state: AppState, habit: Habit, evaluation: HabitCheck["evaluation"], workouts: HealthSample[]): string {
  const { rule, log, status } = evaluation;
  if (!rule) return "";
  const disabled = isFuture(state.selectedDate);
  const isComplete = status === "success";
  const supportsExerciseDetails = habit.id === "habit-exercise";
  const fromHealth = log?.source === "apple-health" && isComplete;
  const isAvoid = rule.direction === "avoid";
  const isSlip = log?.booleanValue === false;
  const numeric = rule.inputType === "number";
  const description = fromHealth ? "Done via Apple Health"
    : numeric ? targetLabel(habit, rule)
    : status === "missed" ? isAvoid ? "Unconfirmed" : "Missed"
    : !isAvoid && isSlip ? "Skipped" : "";

  return `
    <article class="habit-check habit-status-${status}" data-habit-card-id="${escapeHtml(habit.id)}" style="--habit-color: ${habit.color}">
      <div class="habit-symbol">${icon(habit.icon, 16)}</div>
      <div class="habit-check-copy"><h3>${escapeHtml(habit.name)}</h3>${description ? `<p>${escapeHtml(description)}</p>` : ""}</div>
      ${numeric ? `<label class="number-entry">
        <span class="sr-only">${escapeHtml(habit.name)} value</span>
        <input inputmode="decimal" type="number" step="any" min="0" data-numeric-log="${escapeHtml(habit.id)}" value="${log?.numericValue ?? ""}" placeholder="—" ${disabled ? "disabled" : ""}/>
        <span>${escapeHtml(rule.unit)}</span>
      </label>` : isAvoid ? `<div class="avoid-actions" role="group" aria-label="${escapeHtml(habit.name)} result">
        <button class="avoid-choice held" data-action="set-boolean" data-value="true" data-habit-id="${escapeHtml(habit.id)}" aria-label="${isComplete ? "Undo held" : "Held"}: ${escapeHtml(habit.name)}" aria-pressed="${isComplete}" ${disabled ? "disabled" : ""}>Held</button>
        <button class="avoid-choice slipped" data-action="set-boolean" data-value="false" data-habit-id="${escapeHtml(habit.id)}" aria-label="${isSlip ? "Undo slip" : "Slipped"}: ${escapeHtml(habit.name)}" aria-pressed="${isSlip}" ${disabled ? "disabled" : ""}>Slipped</button>
      </div>` : `<button class="completion-button ${isComplete ? "is-complete" : ""}" data-action="set-boolean" data-value="true" data-habit-id="${escapeHtml(habit.id)}"
        aria-label="${fromHealth ? `Completed from Apple Health: ${escapeHtml(habit.name)}` : `${isComplete ? "Undo" : "Complete"} ${escapeHtml(habit.name)}`}" aria-pressed="${isComplete}" ${disabled || fromHealth ? "disabled" : ""}>${icon("check", 20)}</button>`}
      ${supportsExerciseDetails ? renderExerciseDetails(habit, log?.exerciseDetails ?? null, disabled, state.selectedDate, workouts, fromHealth, isSlip) : ""}
    </article>
  `;
}

function renderExerciseDetails(
  habit: Habit,
  details: ExerciseDetails | null,
  disabled: boolean,
  localDate: string,
  workouts: HealthSample[],
  fromHealth: boolean,
  manuallyMissed: boolean,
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
      ${workouts.length && (fromHealth || manuallyMissed) ? `<button class="secondary-button workout-correction" data-action="set-boolean" data-value="false" data-habit-id="${escapeHtml(habit.id)}" ${disabled ? "disabled" : ""}>${fromHealth ? "Mark exercise as missed" : "Use Apple Health check-in"}</button>` : ""}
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
