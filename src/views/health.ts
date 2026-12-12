import { sampleSource, summarizeHealthDay, type HealthSample } from "../domain/health";
import { dayTimeline } from "../domain/operating";
import { escapeHtml, icon } from "../ui";
import { chartTicks, plot, plotX } from "./operating";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const nowFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const format = (value: number | null | undefined, unit: string) => value == null ? "—" :
  `${number.format(value)}${unit ? ` <small>${unit}</small>` : ""}`;

export function renderHealthStatus(lastImport: string | null) {
  return lastImport ? `Imported ${nowFormat.format(new Date(lastImport))}` : "Connect Apple Health";
}

export function renderHealthSettings(lastImport: string | null, busy: boolean, message: string) {
  const disabled = busy ? "disabled" : "";
  return `
    <div class="section-heading"><h2>Apple Health</h2></div>
    <p class="settings-note">In Health, open your profile and choose Export All Health Data. Unzip in Files and select <strong>export.xml</strong>. Health samples stay in this browser.</p>
    <div class="button-stack">
      <button class="secondary-button wide" data-action="import-health" ${disabled}>${icon("upload", 18)} Import Apple Health XML</button>
      <input id="appleHealthFile" type="file" accept=".xml,application/xml,text/xml" hidden />
      <button class="secondary-button wide" data-action="restore-health" ${disabled}>${icon("upload", 18)} Import Shortcut JSON or restore backup</button>
      <input id="healthBackupFile" type="file" accept=".json,application/json" hidden />
      ${lastImport ? `
        <button class="secondary-button wide" data-action="export-health" ${disabled}>${icon("download", 18)} Export health backup</button>
        <details><summary>Export a date range</summary><form id="healthExportForm" class="health-export">
          <label class="field"><span>From</span><input name="from" type="date" required /></label>
          <label class="field"><span>Through</span><input name="through" type="date" required /></label>
          <button name="format" value="json" class="secondary-button" ${disabled}>JSON</button><button name="format" value="csv" class="secondary-button" ${disabled}>CSV</button>
        </form></details>
        <button class="danger-button" data-action="clear-health" ${disabled}>Delete health history</button>` : ""}
    </div>
    <p class="settings-note">${lastImport ? `Last file import ${escapeHtml(Date.parse(lastImport) ? new Date(lastImport).toLocaleString() : "")}` : "Choose a file to start your health history."}</p>
    <p class="health-message" role="status">${escapeHtml(message)}</p>`;
}

function tile(label: string, value: string, sub = "Unavailable", kind = "") {
  return `<div class="command-metric ${kind}"><dt>${label}</dt><dd>${value}</dd><small>${sub}</small></div>`;
}

export function renderHealthDay(samples: HealthSample[], date: string, now = Date.now()) {
  const data = summarizeHealthDay(samples, date, now);
  const { buckets, latest, dietaryEnergy, sources } = data;
  const { start, end, fraction } = dayTimeline(date);
  const recordedHours = buckets.filter(bucket => bucket.count > 0);
  const upper = Math.max(200, ...recordedHours.map(bucket => Math.ceil(bucket.max / 40) * 40));
  const y = (value: number) => plot.bottom - value / upper * (plot.bottom - plot.top);
  const intervalTime = new Intl.DateTimeFormat(undefined, {
    hour: "numeric", minute: "2-digit", ...(end - start === 86_400_000 ? {} : { timeZoneName: "shortOffset" }),
  });
  const macros = ["Protein", "Carbs", "Fat"];
  const kcal = data.macros.map((grams, i) => grams === null ? null : grams * (i === 2 ? 9 : 4));
  const macroTotal = kcal.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const amount = (value: number | null, unit: string) => format(value === null ? null : Math.round(value), unit);
  const sleep = data.sleep === null ? "—" : `${Math.floor(Math.round(data.sleep) / 60)}<small>h</small> ${Math.round(data.sleep) % 60}<small>m</small>`;
  const workoutName = (raw: string) => escapeHtml(raw.replace(/^HKWorkoutActivityType/, "").replace(/([a-z])([A-Z])/g, "$1 $2"));

  return `
    <section class="command-panel physiology-panel" aria-labelledby="physiology-title">
      <header><h2 id="physiology-title">Physiology</h2><span>Apple Health</span></header>
      <dl class="command-metrics">
        ${tile("Sleep", sleep, data.sleep === null ? "Unavailable" : "Asleep · wake date")}
        ${tile("Resting HR", format(data.restingHeart?.value, "bpm"), data.restingHeart ? "Latest recorded" : "Unavailable")}
        ${tile("HRV", format(data.hrv?.value, "ms"), data.hrv ? data.hrvMethod : "Unavailable")}
      </dl>
    </section>
    <section class="command-panel heart-panel" aria-labelledby="heart-title">
      <header><h2 id="heart-title">Heart rate</h2><span>Latest recorded</span></header>
      <div class="heart-reading"><strong>${format(latest?.value, "bpm")}</strong>
        <span>${latest ? `${escapeHtml(time.format(latest.start))} · ${escapeHtml(sampleSource(latest))}` : "No heart rate readings for this date."}</span></div>
      <svg class="day-chart health-day-chart" viewBox="0 0 ${plot.width} ${plot.height}" role="img" aria-label="Hourly heart rate ranges and averages">
        ${[upper, upper * 0.75, upper * 0.5, upper * 0.25, 0].map(value => `<line class="chart-grid-line" x1="${plot.left}" x2="${plot.right}" y1="${y(value)}" y2="${y(value)}"/><text x="${plot.left - 8}" y="${y(value) + 4}" text-anchor="end">${value}</text>`).join("")}
        ${now >= start && now < end ? `<line class="chart-now" x1="${plotX(fraction(now))}" x2="${plotX(fraction(now))}" y1="${plot.top}" y2="${plot.bottom}"/>` : ""}
        ${recordedHours.map((bucket, index) => {
          const x = plotX(fraction((bucket.start + bucket.end) / 2));
          return `<g class="heart-bar${index === recordedHours.length - 1 ? " selected" : ""}" data-action="select-health-hour" data-hour="${index}" aria-hidden="true">
            <rect x="${x - 9}" y="${plot.top}" width="18" height="${plot.bottom - plot.top}" fill="transparent"/>
            <line x1="${x}" x2="${x}" y1="${y(bucket.max)}" y2="${y(bucket.min) + 0.1}"/>
            <circle cx="${x}" cy="${y(bucket.sum / bucket.count)}" r="3.1"/></g>`;
        }).join("")}
        ${chartTicks(date)}
      </svg>
      ${recordedHours.length ? `
        <div class="heart-hour-control">
          <label class="field"><span>Hourly detail</span><select data-health-hour>
            ${recordedHours.map((bucket, i) => `<option value="${i}" ${i === recordedHours.length - 1 ? "selected" : ""}>${escapeHtml(intervalTime.format(bucket.start))}</option>`).join("")}
          </select></label>
          <div class="heart-hour-values" aria-live="polite">${recordedHours.map((bucket, i) => `<dl data-hour-detail="${i}" ${i === recordedHours.length - 1 ? "" : "hidden"}>
            <div><dt>Min</dt><dd>${number.format(bucket.min)}</dd></div><div><dt>Max</dt><dd>${number.format(bucket.max)}</dd></div>
            <div><dt>Avg</dt><dd>${number.format(bucket.sum / bucket.count)}</dd></div><div><dt>Samples</dt><dd>${bucket.count}</dd></div>
          </dl>`).join("")}</div>
        </div>
        <details><summary>Hourly ranges${sources.length > 1 ? " from the latest source" : ""}</summary>
          <table class="health-hour-table"><caption>Heart rate in bpm</caption>
            <thead><tr><th scope="col">Hour starting</th><th scope="col">Min</th><th scope="col">Max</th><th scope="col">Avg</th><th scope="col">Samples</th></tr></thead>
            <tbody>${recordedHours.map(bucket => `<tr><th scope="row">${escapeHtml(intervalTime.format(bucket.start))}</th>
              <td>${number.format(bucket.min)}</td><td>${number.format(bucket.max)}</td><td>${number.format(bucket.sum / bucket.count)}</td><td>${bucket.count}</td></tr>`).join("")}</tbody>
          </table></details>` : ""}
    </section>
    <section class="command-panel nutrition-panel" aria-labelledby="nutrition-title">
      <header><h2 id="nutrition-title">Nutrition &amp; energy</h2><span>${data.partial ? "Day incomplete" : "Daily record"}</span></header>
      <dl class="command-metrics">
        ${tile("Consumed", amount(data.intake, "kcal"), data.intake === null ? "Unavailable" : "Recorded intake")}
        ${tile("Total expended", amount(data.expended, "kcal"), data.expended !== null ? "Estimated" : data.active === null ? "Unavailable" : `${number.format(Math.round(data.active))} active only`)}
        ${tile("Net balance", amount(data.balance, "kcal"), data.balance === null ? "Unavailable" : "Recorded intake − estimate")}
      </dl>
      <div class="macro-bar ${macroTotal && kcal.every(value => value !== null) ? "" : "empty"}" aria-label="Macro energy distribution">
        ${macroTotal && kcal.every(value => value !== null) ? kcal.map((value, i) => `<span class="macro-${i}" style="flex-grow:${value}" title="${macros[i]} ${Math.round(value! / macroTotal * 100)}%"></span>`).join("") : ""}
      </div>
      <dl class="command-metrics macro-metrics">${macros.map((name, i) => tile(`<i></i>${name}`, format(data.macros[i], "g"),
        macroTotal && kcal.every(value => value !== null) ? `${Math.round(kcal[i]! / macroTotal * 100)}% of macro kcal` : "", `macro-key-${i}`)).join("")}</dl>
      <dl class="command-metrics activity-metrics">
        ${tile("Steps", amount(data.steps, ""), data.steps === null ? "Unavailable" : "Recorded steps")}
        ${tile("Exercise", amount(data.exercise, "min"), data.exercise === null ? "Unavailable" : "Recorded workout time")}
      </dl>
      ${dietaryEnergy.length || data.workouts.length ? `<div class="nutrition-details">
        ${dietaryEnergy.length ? `<details><summary>${dietaryEnergy.length} recorded ${dietaryEnergy.length === 1 ? "entry" : "entries"}</summary>
          <p class="settings-note">Source timestamps may differ from meal times.</p>
          <ul class="health-intake-list">${dietaryEnergy.slice(-5).reverse().map(sample => `<li><strong>${format(sample.value, "kcal")}</strong>
            <span>${escapeHtml(time.format(sample.start))} · ${escapeHtml(sampleSource(sample))}</span></li>`).join("")}</ul></details>` : ""}
        ${data.workouts.length ? `<details><summary>Workouts</summary><ul class="health-intake-list">${data.workouts.map(sample =>
          `<li><strong>${workoutName(sample.attributes.workoutActivityType ?? "Workout")}</strong><span>${format(sample.value, "min")} · ${escapeHtml(sampleSource(sample))}</span></li>`).join("")}</ul></details>` : ""}</div>` : ""}
    </section>`;
}
