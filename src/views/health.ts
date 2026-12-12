import { sampleSource, sourceKey, summarizeHealthDay, type HealthSample } from "../domain/health";
import { addDays } from "../domain/dates";
import { dayTimeline } from "../domain/operating";
import { escapeHtml, icon } from "../ui";
import { chartTicks, dashboardTimeline, plot, plotX } from "./operating";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const nowFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const format = (value: number | null | undefined, unit: string) => value == null ? "—" :
  `${number.format(value)}${unit ? ` <small>${unit}</small>` : ""}`;

export const appleHealthShortcut = "shortcuts://run-shortcut?name=Routine%20Command%20Health";

export function renderHealthStatus(lastImport: string | null, source = "file", enabled = false) {
  if (!lastImport) return enabled ? "Sync Apple Health" : "Connect Apple Health";
  const timestamp = new Date(lastImport);
  const display = timestamp.toDateString() === new Date().toDateString() ? time : nowFormat;
  return `${source === "shortcut" ? "Synced" : "Imported"} ${display.format(timestamp)}`;
}

export function renderHealthSettings(lastImport: string | null, busy: boolean, message: string, shortcutEnabled: boolean) {
  const disabled = busy ? "disabled" : "";
  return `
    <div class="section-heading"><h2>Apple Health</h2></div>
    <div class="health-shortcut-setup">
      <div class="setting-row"><div><strong>iPhone Shortcut</strong><span>Sync recent readings using your iPhone’s local clipboard.</span></div>
        <button class="secondary-button small" data-action="toggle-health-shortcut" aria-label="${shortcutEnabled ? "Disable" : "Enable"} iPhone Shortcut" ${disabled}>${shortcutEnabled ? "Disable" : "Enable"}</button>
      </div>
      ${shortcutEnabled ? `<div class="button-stack">
        <button class="primary-button" data-action="sync-health-shortcut" ${disabled}>Sync Apple Health</button>
        <a class="secondary-button" href="${appleHealthShortcut}">Run iPhone Shortcut</a>
      </div>` : ""}
      <details><summary>Set up the iPhone Shortcut</summary>
        <ol class="health-shortcut-steps">
          <li>In Shortcuts, create <strong>Routine Command Health</strong>. Add <strong>Find Health Samples</strong> for the last 48 hours. Start with Heart Rate.</li>
          <li>Use the <a href="https://github.com/cryphipdesigns-code/routine-command#iphone-shortcut-sync" target="_blank" rel="noopener noreferrer">Shortcut field guide</a> to turn the samples into Routine Command JSON.</li>
          <li>Finish with <strong>Copy to Clipboard</strong>. Turn on <strong>Local Only</strong> and set an expiration. Run it manually or add a Time of Day automation.</li>
          <li>Tap <strong>Sync Apple Health</strong> here or the refresh button on Today. If iOS asks, tap <strong>Paste</strong>.</li>
        </ol>
      </details>
    </div>
    <p class="settings-note">For a full history import, export your Health data and choose the unzipped <strong>export.xml</strong>.</p>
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
    <p class="settings-note">${lastImport ? `Last import ${escapeHtml(Date.parse(lastImport) ? new Date(lastImport).toLocaleString() : "")}` : "No health data imported yet."}</p>
    <p class="health-message" role="status">${escapeHtml(message)}</p>`;
}

function tile(label: string, value: string, sub = "Unavailable", kind = "") {
  return `<div class="command-metric ${kind}"><dt>${label}</dt><dd>${value}</dd><small>${sub}</small></div>`;
}

function dayChange(current: number | null, previous: number | null, unit: string, sameSource: boolean) {
  if (current === null || previous === null || !sameSource) return "";
  const change = Math.round(current - previous);
  if (change === 0) return "";
  const direction = change > 0 ? "↑" : "↓";
  return `<span class="metric-delta" title="Compared with the previous day">${direction} ${number.format(Math.abs(change))} ${unit}<span class="chart-sr-only"> compared with the previous day</span></span>`;
}

export function renderPhysiology(samples: HealthSample[], date: string, now: number) {
  const data = summarizeHealthDay(samples, date, now);
  const previous = summarizeHealthDay(samples, addDays(date, -1), now);
  const comparable = (a: HealthSample | undefined, b: HealthSample | undefined) => !!a && !!b && sourceKey(a) === sourceKey(b);
  const total = data.sleep === null ? null : Math.round(data.sleep);
  const sleep = total === null ? "—" : `${Math.floor(total / 60)}h ${total % 60}m`;
  return `
    <h2 id="physiology-title" class="chart-sr-only">Physiology</h2>
    <dl class="command-metrics">
      ${tile("Sleep", sleep, total === null ? "Unavailable" : dayChange(data.sleep, previous.sleep, "min", !!data.sleepSource && data.sleepSource === previous.sleepSource))}
      ${tile("Resting HR", format(data.restingHeart?.value, "bpm"), !data.restingHeart ? "Unavailable" :
        dayChange(data.restingHeart.value, previous.restingHeart?.value ?? null, "bpm", comparable(data.restingHeart, previous.restingHeart)))}
      ${tile("HRV", format(data.hrv?.value, "ms"), !data.hrv ? "Unavailable" :
        dayChange(data.hrv.value, previous.hrv?.value ?? null, "ms", data.hrvMethod === previous.hrvMethod && comparable(data.hrv, previous.hrv)) +
        `<span class="chart-sr-only"> ${data.hrvMethod}</span>`)}
    </dl>`;
}

export function renderHealthDay(samples: HealthSample[], date: string, now = Date.now(), fullDay = false) {
  const data = summarizeHealthDay(samples, date, now);
  const { buckets, latest, dietaryEnergy, sources } = data;
  const timeline = dashboardTimeline(date, now, fullDay);
  const { start, end, fraction } = timeline;
  const recordedHours = buckets.filter(bucket => bucket.count > 0);
  const displayedHours = buckets.map((bucket, index) => ({ ...bucket, index })).filter(bucket => {
    const center = (bucket.start + bucket.end) / 2;
    return center >= start && center < end;
  });
  const selected = displayedHours.filter(bucket => bucket.count > 0).at(-1)
    ?? displayedHours.filter(bucket => bucket.start <= now).at(-1) ?? displayedHours[0]!;
  const lower = Math.min(40, ...recordedHours.map(bucket => Math.floor(bucket.min / 40) * 40));
  const upper = Math.max(160, ...recordedHours.map(bucket => Math.ceil(bucket.max / 40) * 40));
  const y = (value: number) => plot.bottom - (value - lower) / (upper - lower) * (plot.bottom - plot.top);
  const day = dayTimeline(date);
  const intervalTime = new Intl.DateTimeFormat(undefined, {
    hour: "numeric", minute: "2-digit", ...(day.end - day.start === 86_400_000 ? {} : { timeZoneName: "shortOffset" }),
  });
  const macros = ["Protein", "Carbs", "Fat"];
  const kcal = data.macros.map((grams, i) => grams === null ? null : grams * (i === 2 ? 9 : 4));
  const macroTotal = kcal.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const amount = (value: number | null, unit: string) => format(value === null ? null : Math.round(value), unit);
  const workoutName = (raw: string) => escapeHtml(raw.replace(/^HKWorkoutActivityType/, "").replace(/([a-z])([A-Z])/g, "$1 $2"));

  return `
    <section class="command-panel heart-panel" aria-labelledby="heart-title">
      <header><h2 id="heart-title">Heart rate</h2></header>
      <div class="heart-reading"><strong>${format(latest?.value, "bpm")}</strong>
        <div><span>${latest ? "Latest recorded" : "No heart rate readings for this date."}</span>
        ${latest ? `<small>${escapeHtml(time.format(latest.start))} · ${escapeHtml(sampleSource(latest))}</small>` : ""}</div></div>
      <svg class="day-chart health-day-chart" viewBox="0 0 ${plot.width} ${plot.height}" role="img" aria-label="Hourly heart rate ranges and averages">
        ${Array.from({ length: 4 }, (_, index) => Math.round(upper - (upper - lower) * index / 3)).map(value => `<line class="chart-grid-line" x1="${plot.left}" x2="${plot.right}" y1="${y(value)}" y2="${y(value)}"/><text x="${plot.left - 8}" y="${y(value) + 4}" text-anchor="end">${value}</text>`).join("")}
        ${now >= start && now < end ? `<line class="chart-now" x1="${plotX(fraction(now))}" x2="${plotX(fraction(now))}" y1="${plot.top}" y2="${plot.bottom}"/>` : ""}
        ${displayedHours.filter(bucket => bucket.count > 0).map(bucket => {
          const center = (bucket.start + bucket.end) / 2;
          const x = plotX(fraction(center));
          return `<g class="heart-bar${bucket.index === selected.index ? " selected" : ""}" data-action="select-health-hour" data-hour="${bucket.index}" aria-hidden="true">
            <rect x="${x - 9}" y="${plot.top}" width="18" height="${plot.bottom - plot.top}" fill="transparent"/>
            <line x1="${x}" x2="${x}" y1="${y(bucket.max)}" y2="${y(bucket.min) + 0.1}"/>
            <circle cx="${x}" cy="${y(bucket.sum / bucket.count)}" r="3.1"/></g>`;
        }).join("")}
        ${chartTicks(timeline)}
      </svg>
      ${recordedHours.length ? `
        <div class="heart-hour-control">
          <input class="heart-scrubber" type="range" min="${displayedHours[0]!.index}" max="${displayedHours.at(-1)!.index}" value="${selected.index}"
            aria-label="Hourly detail" aria-valuetext="${escapeHtml(intervalTime.format(selected.start))}" data-health-hour>
          <div class="heart-hour-values" aria-live="polite">${displayedHours.map(bucket => `<div data-hour-detail="${bucket.index}" ${bucket.index === selected.index ? "" : "hidden"}>
            <header><span>${escapeHtml(intervalTime.format(bucket.start))} – ${escapeHtml(intervalTime.format(bucket.end))}</span><small>${bucket.count} ${bucket.count === 1 ? "sample" : "samples"}</small></header>
            <dl><div><dt>Minimum</dt><dd>${format(bucket.count ? bucket.min : null, "bpm")}</dd></div><div><dt>Maximum</dt><dd>${format(bucket.count ? bucket.max : null, "bpm")}</dd></div>
            <div><dt>Average</dt><dd>${format(bucket.count ? bucket.sum / bucket.count : null, "bpm")}</dd></div></dl>
          </div>`).join("")}</div>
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
        ${tile("Consumed", amount(data.intake, "kcal"), data.intake === null ? "Unavailable" : "")}
        ${tile("Expended", amount(data.expended, "kcal"), data.expended !== null ? "Estimated total" : data.active === null ? "Unavailable" : `${number.format(Math.round(data.active))} active only`)}
        ${tile("Net balance", amount(data.balance, "kcal"), data.balance === null ? "Unavailable" : "")}
      </dl>
      <div class="macro-bar ${macroTotal && kcal.every(value => value !== null) ? "" : "empty"}" aria-label="Macro energy distribution">
        ${macroTotal && kcal.every(value => value !== null) ? kcal.map((value, i) => `<span class="macro-${i}" style="flex-grow:${value}" title="${macros[i]} ${Math.round(value! / macroTotal * 100)}%"></span>`).join("") : ""}
      </div>
      <dl class="command-metrics macro-metrics">${macros.map((name, i) => tile(`<i></i>${name}`, format(data.macros[i], "g"), "", `macro-key-${i}`)).join("")}</dl>
      <dl class="command-metrics activity-metrics">
        ${tile("Steps", amount(data.steps, ""), data.steps === null ? "Unavailable" : "")}
        ${tile("Exercise", amount(data.exercise, "min"), data.exercise === null ? "Unavailable" : "")}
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
