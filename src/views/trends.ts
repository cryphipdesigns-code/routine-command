import type { AppState, Habit } from "../types";
import { combinedPeriodStats, periodStats } from "../domain/compliance";
import { addDays, dateRange, todayKey } from "../domain/dates";
import { escapeHtml, formatPercent, icon } from "../ui";
import { activeHabits, emptyState } from "./shared";
import { renderSignalSummary } from "./signal-summary";
import { renderHistoryHeader } from "./review";
import { isDaySecured, momentumSummary } from "../domain/momentum";
import { workoutCalories, type HealthDay } from "../domain/health";

export function renderTrends(state: AppState, healthDays: ReadonlyMap<string, HealthDay>): string {
  const habits = activeHabits(state);
  const end = todayKey();
  const start = addDays(end, -29);
  const overall = combinedPeriodStats({
    habits,
    rules: state.rules,
    logs: state.logs,
    exceptions: state.exceptions,
    start,
    end,
  });
  const checkins = state.checkins.filter((item) => item.localDate >= start && item.localDate <= end);
  const moodAverage = average(checkins.map((item) => item.mood));
  const productivityAverage = average(checkins.map((item) => item.productivity));
  const completedDays = dateRange(start, end).filter(date => isDaySecured(state, date)).length;
  const reward = state.settings.personalReward.trim();
  const rewardUnlocked = reward && momentumSummary(state).rewardUnlocked;

  return `
    <div class="view-stack history-view trends-view">
      ${renderHistoryHeader("trends")}
      <section class="metric-strip habit-trend-metrics" aria-label="Last 30 days">
        <article><span>Adherence · 30 days</span><strong>${formatPercent(overall.adherence)}</strong><small>${overall.successful} met · ${overall.missed} missed</small></article>
        <article><span>Days completed</span><strong>${completedDays}</strong><small>All required check-ins</small></article>
      </section>

      ${habits.length ? renderHabitTrends(state, habits, start, end) : emptyState("Nothing to chart", "Your trends will appear after you add habits.")}

      ${renderObservation(state, habits, end)}
      ${reward ? `<details class="surface history-signals"><summary>Personal reward</summary><p><strong>${escapeHtml(reward)}</strong> · ${rewardUnlocked ? "Unlocked" : `${Math.round(state.settings.rewardTarget * 100)}% weekly adherence target`}</p></details>` : ""}

      <details class="section-block trend-health" data-trend-health>
        <summary><strong>Health &amp; daily signals</strong><small>Last 30 days · not scored</small></summary>
        <div class="trend-health-content">
          ${renderAppleHealthTrends(dateRange(start, end).map(date => healthDays.get(date)).filter((day): day is HealthDay => day !== undefined))}
          ${renderSignalSummary(state, start, end, "30-day signal averages")}
          ${moodAverage !== null || productivityAverage !== null ? `<div class="metric-strip habit-trend-metrics">
            ${moodAverage === null ? "" : `<article><span>Avg. mood</span><strong>${moodAverage}</strong><small>out of 5</small></article>`}
            ${productivityAverage === null ? "" : `<article><span>Avg. productivity</span><strong>${productivityAverage}</strong><small>out of 5</small></article>`}
          </div>` : ""}
          ${renderCheckinChart(state, start, end)}
        </div>
      </details>
    </div>
  `;
}

function renderAppleHealthTrends(days: HealthDay[]): string {
  const sleep = days.flatMap(day => day.sleep === null ? [] : [day.sleep]);
  const burned = days.flatMap(day => day.partial || day.expended === null ? [] : [day.expended]);
  const workouts = days.flatMap(day => day.workouts);
  const workoutEnergy = workouts.flatMap(workout => { const value = workoutCalories(workout); return value === null ? [] : [value]; });
  if (!sleep.length && !burned.length && !workouts.length) return "";
  const roundedAvg = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
  const number = new Intl.NumberFormat();
  const minutes = sleep.length ? roundedAvg(sleep) : 0;
  return `<section class="section-block" aria-labelledby="health-trend-heading">
    <div class="section-heading"><h2 id="health-trend-heading">Apple Health averages</h2></div>
    <div class="metric-strip health-trend-metrics">
      ${sleep.length ? `<article><span>Time asleep</span><strong>${Math.floor(minutes / 60)}h ${minutes % 60}m</strong><small>${sleep.length} ${sleep.length === 1 ? "day" : "days"} recorded</small></article>` : ""}
      ${burned.length ? `<article><span>Calories burned</span><strong>${number.format(roundedAvg(burned))}</strong><small>kcal · ${burned.length} ${burned.length === 1 ? "full day" : "full days"}</small></article>` : ""}
      ${workouts.length ? `<article><span>Workouts recorded</span><strong>${workouts.length}</strong><small>${workoutEnergy.length ? `${number.format(roundedAvg(workoutEnergy))} kcal avg · ${workoutEnergy.length} with data` : "No calorie readings"}</small></article>` : ""}
    </div>
  </section>`;
}

function renderHabitTrends(state: AppState, habits: Habit[], start: string, end: string): string {
  return `
    <section class="section-block">
      <div class="section-heading"><div><p class="eyebrow">Consistency</p><h2>Habit adherence</h2></div><span class="section-icon">${icon("trends", 19)}</span></div>
      <div class="trend-bars">
        ${habits
          .map((habit) => {
            const stats = periodStats({ habit, rules: state.rules, logs: state.logs, exceptions: state.exceptions, start, end });
            const percent = Math.round((stats.adherence ?? 0) * 100);
            return `<article style="--habit-color:${habit.color}"><div class="trend-bar-label"><span><i></i>${escapeHtml(habit.name)}${habit.optional ? '<em class="inline-optional">Optional</em>' : ""}</span><strong>${habit.optional ? "Optional" : formatPercent(stats.adherence)}</strong></div><div class="trend-track"><i style="width:${percent}%"></i></div><small>${stats.successful} met · ${stats.missed} missed${stats.pending ? ` · ${stats.pending} open` : ""}</small></article>`;
          })
          .join("")}
      </div>
    </section>
  `;
}

function renderCheckinChart(state: AppState, start: string, end: string): string {
  const dates = dateRange(start, end);
  const points = dates
    .map((date, index) => {
      const checkin = state.checkins.find((item) => item.localDate === date);
      if (checkin?.mood === null || checkin?.mood === undefined) return null;
      return { x: (index / (dates.length - 1)) * 280 + 10, y: 90 - ((checkin.mood - 1) / 4) * 70 };
    })
    .filter((point): point is { x: number; y: number } => point !== null);
  const pointString = points.map((point) => `${point.x},${point.y}`).join(" ");
  return `
    <section class="section-block checkin-chart-card">
      <div class="section-heading"><div><p class="eyebrow">Wellbeing</p><h2>Mood check-ins</h2></div></div>
      ${
        points.length > 1
          ? `<svg class="line-chart" viewBox="0 0 300 105" role="img" aria-label="Mood trend over thirty days"><path d="M10 20H290M10 55H290M10 90H290" class="chart-grid"/><polyline points="${pointString}"/><g>${points.map((point) => `<circle cx="${point.x}" cy="${point.y}" r="3"/>`).join("")}</g></svg><div class="chart-axis"><span>30 days ago</span><span>Today</span></div>`
          : `<div class="mini-empty"><p>Record mood on at least two days to see a line.</p></div>`
      }
    </section>
  `;
}

function renderObservation(state: AppState, habits: Habit[], end: string): string {
  const start = addDays(end, -6);
  const needsSupport = habits.filter(habit => !habit.optional).map(habit => ({
    habit,
    missed: periodStats({ habit, rules: state.rules, logs: state.logs, exceptions: state.exceptions, start, end }).missed,
  })).filter(item => item.missed >= 2).sort((a, b) => b.missed - a.missed)[0];
  if (!needsSupport) return "";
  const { habit, missed } = needsSupport;
  return `<section class="section-block observations-card"><h2>One adjustment to try</h2>
    <p><strong>${escapeHtml(habit.name)}</strong> missed ${missed} check-ins in the past week. ${habit.direction === "avoid"
      ? "Pick an alternative in advance for the time it’s hardest to hold." : "Try pairing it with something you already do."}</p></section>`;
}

function average(values: Array<number | null>): string | null {
  const valid = values.filter((value): value is number => value !== null);
  if (!valid.length) return null;
  return (valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(1);
}
