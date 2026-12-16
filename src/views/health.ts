import { metric, sampleSource, sourceKey, summarizeHealthDay, workoutCalories, workoutName, type HealthSample } from "../domain/health";
import { addDays } from "../domain/dates";
import { dayTimeline } from "../domain/operating";
import { escapeHtml, icon } from "../ui";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const hourLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric" });
const plot = { left: 38, right: 470, top: 12, bottom: 132, width: 480, height: 160 };
const plotX = (fraction: number) => plot.left + (plot.right - plot.left) * fraction;
const nowFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const format = (value: number | null | undefined, unit: string) => value == null ? "—" :
  `${number.format(value)}${unit ? ` <small>${unit}</small>` : ""}`;

export const appleHealthShortcut = "shortcuts://run-shortcut?name=Routine%20Command%20Health";

export function renderHealthConnection(state: { signedIn: boolean; paired: boolean; received: string | null; link: string | null; message: string; busy: boolean }) {
  const date = state.received && Number.isFinite(Date.parse(state.received)) ? new Date(state.received) : null;
  const button = state.paired ? "Get a new pairing link" : "Create pairing link";
  return `<details data-health-connection ${state.paired || state.link || state.message ? "open" : ""}>
    <summary>Automatic sync · free with PulsHealth</summary>
    <p class="settings-note">Install <a href="https://apps.apple.com/us/app/pulshealth/id6757657354" target="_blank" rel="noopener noreferrer">PulsHealth</a> on your iPhone and pair from here. In PulsHealth, under <strong>Raw Samples → Edit</strong>, select <strong>Sleep Stages, Dietary Energy, Active Energy, Resting Energy, and Workouts</strong>. Tap <strong>Apply &amp; Start Sync</strong>. No PulsHealth account or subscription needed.</p>
    <p class="settings-note">To try <strong>Heart Rate</strong> with the five free slots, select it in place of <strong>Resting Energy</strong>. Total and net calories need resting energy. Find synced readings on <strong>Today → Health &amp; daily signals → More health data</strong>. All six types can sync together on PulsHealth Pro.</p>
    <p class="settings-note">Pairing sends those readings to your private Routine Command account. Only recent readings are used. Disconnect to remove the server copy; ZIP imports stay on your device.</p>
    ${state.signedIn ? `<div class="button-stack">
      ${state.link ? `<a class="primary-button" href="${escapeHtml(state.link)}">Open pairing in PulsHealth</a>` : `<button class="secondary-button" data-action="pair-health" ${state.busy ? "disabled" : ""}>${button}</button>`}
      ${state.paired ? `<button class="secondary-button" data-action="disconnect-health" ${state.busy ? "disabled" : ""}>Disconnect automatic sync</button>` : ""}
    </div>` : `<p class="settings-note">Sign in under Device Sync on this page, then come back here to pair.</p>`}
    ${state.paired ? `<p class="settings-note">${date ? `Last received ${escapeHtml(nowFormat.format(date))}` : "Waiting for the first sync. Keep PulsHealth open and the iPhone unlocked until readings arrive."}</p>` : ""}
    ${state.paired ? `<details><summary>Missing a workout?</summary><p class="settings-note">Check whether it appears under <strong>Explore → Workouts</strong> in PulsHealth. If it does, confirm <strong>Workouts</strong> itself is enabled under <strong>Raw Samples</strong>, then apply and sync. Workout Routes and Enhanced Workout Data aren’t required.</p></details>` : ""}
    ${state.message ? `<p class="settings-note" aria-live="polite">${escapeHtml(state.message)}</p>` : ""}
  </details>`;
}

export function renderHealthStatus(lastImport: string | null, source = "file", enabled = false) {
  if (!lastImport) return enabled ? "Sync Apple Health" : "Connect Apple Health";
  const timestamp = new Date(lastImport);
  const display = timestamp.toDateString() === new Date().toDateString() ? time : nowFormat;
  return `${source === "shortcut" ? "Synced" : "Imported"} ${display.format(timestamp)}`;
}

export function renderShortcutPasteForm(busy = false) {
  return `<form class="button-stack health-shortcut-paste" data-health-shortcut-paste>
    <label class="field"><span>Paste the result copied by Shortcuts</span><textarea name="transfer" rows="2" placeholder="For example, 1450 kcal" autocomplete="off" spellcheck="false" required></textarea></label>
    <p class="health-message" aria-live="polite" data-shortcut-calorie-preview></p>
    <button class="primary-button" type="submit" ${busy ? "disabled" : ""}>Import pasted result</button>
  </form>`;
}

export function renderHealthSettings(lastImport: string | null, busy: boolean, message: string, shortcutEnabled: boolean) {
  const disabled = busy ? "disabled" : "";
  return `
    <div class="section-heading"><h2>Apple Health</h2></div>
    <div data-health-connection-slot></div>
    <p class="settings-note">On iPhone, open <strong>Health → profile → Export All Health Data</strong> and save the ZIP to Files. Select it here as-is. Nothing is uploaded.</p>
    <div class="button-stack">
      <button class="primary-button wide" data-action="import-health" ${disabled}>${icon("upload", 18)} Import Apple Health export</button>
      <input id="appleHealthFile" type="file" accept=".zip,.xml,application/zip,application/x-zip-compressed,application/xml,text/xml" hidden />
    </div>
    <p class="health-message" role="status">${escapeHtml(message)}</p>
    <details class="health-shortcut-setup" ${shortcutEnabled ? "open" : ""}><summary>Existing iPhone Shortcut (optional)</summary>
      <div class="setting-row"><div><strong>iPhone Shortcut</strong><span>Run in Shortcuts, return here, then tap Sync to import.</span></div>
        <button class="secondary-button small" data-action="toggle-health-shortcut" aria-label="${shortcutEnabled ? "Disable" : "Enable"} iPhone Shortcut" ${disabled}>${shortcutEnabled ? "Disable" : "Enable"}</button>
      </div>
      ${shortcutEnabled ? `<div class="button-stack">
        <a class="secondary-button" data-action="run-health-shortcut" href="${appleHealthShortcut}">Run iPhone Shortcut</a>
        <button class="primary-button" data-action="sync-health-shortcut" ${disabled}>Sync Apple Health</button>
      </div>` : ""}
      ${shortcutEnabled ? renderShortcutPasteForm(busy) : ""}
      <details><summary>Copy your calorie total</summary>
        <p class="settings-note">Keep the steps that already get today’s calories. Paste a total or the list of calorie entries here to preview what will be saved for today.</p>
        <p class="settings-note">Copy that total and paste it here to save it for today. To include the date in the copied result, use the following steps.</p>
        <ol class="health-shortcut-steps">
          <li>Add <strong>Format Date</strong> for <strong>Current Date</strong> with the custom format <code>yyyy-MM-dd</code>.</li>
          <li>Add a <strong>Text</strong> action with <code>RC Calories|</code>, the <strong>Formatted Date</strong> variable, a second <code>|</code>, and your calorie total variable. It should look like <code>RC Calories|2026-12-15|1450</code>.</li>
          <li>Add <strong>Copy to Clipboard</strong> with that Text as its input and <strong>Local Only</strong> on. Run your Shortcut, return here, then tap <strong>Sync Apple Health</strong>. Choose <strong>Paste</strong> if asked.</li>
        </ol>
      </details>
      <details><summary>Set up the iPhone Shortcut</summary>
        <ol class="health-shortcut-steps">
          <li>Name your existing Shortcut <strong>Routine Command Health</strong> to use the Run button here.</li>
          <li>Start with Sleep or use the readings you already found. Send them as JSON using <strong>Copy to Clipboard</strong> with <strong>Local Only</strong> enabled.</li>
          <li>Run it once with the iPhone unlocked. The output is copied to the clipboard. To see it while testing, add <strong>Quick Look</strong> after Copy to Clipboard using the same JSON text.</li>
          <li>Tap <strong>Sync Apple Health</strong> here or at the top of Today. If iOS asks, tap <strong>Paste</strong>. The sync result shows which readings arrived.</li>
        </ol>
        <p class="settings-note">Once it works, a Shortcuts Time of Day automation can prepare the clipboard. Tap Sync to import when you open Routine Command.</p>
        <details><summary>Fields to use in Shortcuts</summary>
          <p class="settings-note">In <strong>Find Health Samples</strong>, include the last 48 hours. In <strong>Repeat with Each</strong>, make one Dictionary per sample. Set <code>sourceName</code> to Source, <code>startDate</code> and <code>endDate</code> to the sample dates, formatted as <code>yyyy-MM-dd'T'HH:mm:ssXXX</code>. Set <code>type</code> to the identifier below.</p>
          <ul class="health-shortcut-steps" style="overflow-wrap:anywhere">
            <li>Sleep · <code>${metric.sleep}</code>. Use the stage as <code>value</code> (for example, Core).</li>
            <li>Food calories · <code>${metric.intake}</code>. Use the sample’s <code>value</code> and <code>unit</code> (for example, kcal).</li>
            <li>Active energy · <code>${metric.active}</code>. Use the sample’s <code>value</code> and <code>unit</code>.</li>
            <li>Resting energy · <code>${metric.resting}</code>. Use the sample’s <code>value</code> and <code>unit</code>.</li>
            <li>Workouts · <code>${metric.workout}</code>. If your Shortcut can read workout records, use <code>workoutActivityType</code>, <code>duration</code>, <code>durationUnit</code> (min or s), <code>totalEnergyBurned</code> (active calories), and <code>totalEnergyBurnedUnit</code>. Otherwise the Health XML import can read workouts.</li>
          </ul>
          <p class="settings-note">Collect those dictionaries in a Samples list. In a final Dictionary, set <code>format</code> to <code>routine-command-health-transfer</code>, <code>version</code> to the number <code>1</code>, and <code>samples</code> to the Samples list. Send that through <strong>Get Text from Input</strong> to <strong>Copy to Clipboard</strong>.</p>
        </details>
      </details>
    </details>
    <div class="button-stack">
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
    <p class="settings-note">${lastImport ? `Last import ${escapeHtml(Date.parse(lastImport) ? new Date(lastImport).toLocaleString() : "")}` : "No health data imported yet."}</p>`;
}

function tile(label: string, value: string, sub = "", kind = "") {
  return `<div class="command-metric ${kind}"><dt>${label}</dt><dd>${value}</dd><small>${sub}</small></div>`;
}

function dayChange(current: number | null, previous: number | null, unit: string, sameSource: boolean) {
  if (current === null || previous === null || !sameSource) return "";
  const change = Math.round(current - previous);
  if (change === 0) return "";
  const direction = change > 0 ? "↑" : "↓";
  return `<span class="metric-delta" title="Compared with the previous day">${direction} ${number.format(Math.abs(change))} ${unit}<span class="chart-sr-only"> compared with the previous day</span></span>`;
}

function renderPhysiology(data: ReturnType<typeof summarizeHealthDay>, samples: HealthSample[], date: string, now: number) {
  if (!data.restingHeart && !data.hrv) return "";
  const previous = summarizeHealthDay(samples, addDays(date, -1), now);
  const comparable = (a: HealthSample | undefined, b: HealthSample | undefined) => !!a && !!b && sourceKey(a) === sourceKey(b);
  return `
    <dl class="command-metrics extra-health-metrics">
      ${data.restingHeart ? tile("Resting HR", format(data.restingHeart.value, "bpm"),
        dayChange(data.restingHeart.value, previous.restingHeart?.value ?? null, "bpm", comparable(data.restingHeart, previous.restingHeart))) : ""}
      ${data.hrv ? tile("HRV", format(data.hrv.value, "ms"),
        dayChange(data.hrv.value, previous.hrv?.value ?? null, "ms", data.hrvMethod === previous.hrvMethod && comparable(data.hrv, previous.hrv)) +
        `<span class="chart-sr-only"> ${data.hrvMethod}</span>`) : ""}
    </dl>`;
}

function renderHeartRate(data: ReturnType<typeof summarizeHealthDay>, date: string, now: number) {
  const { buckets, latest, sources } = data;
  if (!latest) return "";
  const { start, end, fraction } = dayTimeline(date);
  const recordedHours = buckets.filter(bucket => bucket.count > 0);
  const displayedHours = buckets.map((bucket, index) => ({ ...bucket, index }));
  const selected = displayedHours.filter(bucket => bucket.count > 0).at(-1)
    ?? displayedHours.filter(bucket => bucket.start <= now).at(-1) ?? displayedHours[0]!;
  const lower = Math.min(40, ...recordedHours.map(bucket => Math.floor(bucket.min / 40) * 40));
  const upper = Math.max(160, ...recordedHours.map(bucket => Math.ceil(bucket.max / 40) * 40));
  const y = (value: number) => plot.bottom - (value - lower) / (upper - lower) * (plot.bottom - plot.top);
  const intervalTime = new Intl.DateTimeFormat(undefined, {
    hour: "numeric", minute: "2-digit", ...(end - start === 86_400_000 ? {} : { timeZoneName: "shortOffset" }),
  });
  return `
    <section class="command-panel heart-panel" aria-labelledby="heart-title">
      <header><h2 id="heart-title">Heart rate</h2></header>
      <div class="heart-reading"><strong>${format(latest.value, "bpm")}</strong>
        <div><span>Latest recorded</span><small>${escapeHtml(time.format(latest.start))} · ${escapeHtml(sampleSource(latest))}</small></div></div>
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
        ${[start, ...[6, 12, 18].map(hour => new Date(start).setHours(hour, 0, 0, 0)), end].map(instant =>
          `<text x="${plotX(fraction(instant))}" y="155" text-anchor="${instant === start ? "start" : instant === end ? "end" : "middle"}">${escapeHtml(hourLabel.format(instant))}</text>`).join("")}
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
    </section>`;
}

const amount = (value: number, unit: string) => format(Math.round(value), unit);

export function renderHealthDay(samples: HealthSample[], date: string, now = Date.now(), connected = false) {
  const data = summarizeHealthDay(samples, date, now);
  const { dietaryEnergy, intake, expended, burnThrough, expendedThrough, balance, active, sleep, sleepStart, wakeTime, workouts } = data;
  const macros = ["Protein", "Carbs", "Fat"];
  const kcal = data.macros.map((grams, i) => grams === null ? null : grams * (i === 2 ? 9 : 4));
  const macroTotal = kcal.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const hasMacros = data.macros.some(value => value !== null);
  const hasDetails = data.latest || data.restingHeart || data.hrv || data.steps !== null || hasMacros;
  const hasCalories = intake !== null || burnThrough !== null || active !== null;
  const future = dayTimeline(date).start > now;
  const sleepMinutes = sleep === null ? null : Math.round(sleep);
  const missing = [sleep === null ? "sleep" : "", intake === null ? "food calories" : "", active === null && burnThrough === null ? "energy burned" : ""].filter(Boolean);
  const hasCoreReadings = sleep !== null || hasCalories || workouts.length > 0;
  if (!hasCoreReadings && !hasDetails && (!connected || future)) return "";

  return `<section class="command-panel health-overview" aria-labelledby="health-overview-title">
    <header><h2 id="health-overview-title">Apple Health</h2></header>
    ${sleepMinutes !== null ? `<section class="physiology-panel health-summary-group" aria-label="Sleep">
      <dl class="command-metrics">
        ${tile("Time asleep", `${Math.floor(sleepMinutes / 60)}h ${sleepMinutes % 60}m`)}
        ${sleepStart === null ? "" : tile("Bedtime", escapeHtml(time.format(sleepStart)))}
        ${wakeTime === null ? "" : tile("Wake time", escapeHtml(time.format(wakeTime)))}
      </dl>
    </section>` : ""}
    ${hasCalories ? `<section class="nutrition-panel health-summary-group" aria-label="Calories">
      <dl class="command-metrics">
        ${intake === null ? "" : tile("Calories eaten", amount(intake, "kcal"))}
        ${burnThrough !== null ? tile("Calories burned", amount(burnThrough, "kcal"), (data.partial || expended === null) && expendedThrough !== null ? `Through ${escapeHtml(time.format(expendedThrough))}` : "") : active !== null ? tile("Active calories", amount(active, "kcal"), "Total burn unavailable") : ""}
        ${balance === null ? "" : tile("Net calories", amount(balance, "kcal"), "Eaten minus burned")}
      </dl>
      ${dietaryEnergy.length ? `<details data-health-section="food" class="nutrition-details"><summary>${dietaryEnergy[0]?.attributes.shortcutCalorieDate ? "Imported daily total" : `${dietaryEnergy.length} recorded ${dietaryEnergy.length === 1 ? "entry" : "entries"}`}</summary>
        <ul class="health-intake-list">${dietaryEnergy.slice(-5).reverse().map(sample => `<li><strong>${format(sample.value, "kcal")}</strong>
          <span>${sample.attributes.shortcutCalorieDate ? "" : `${escapeHtml(time.format(sample.start))} · `}${escapeHtml(sampleSource(sample))}</span></li>`).join("")}</ul></details>` : ""}
    </section>` : ""}
    ${workouts.length ? `<section class="workout-panel health-summary-group" aria-label="Workouts"><h3>${workouts.length === 1 ? "Workout" : "Workouts"}</h3><ul class="health-intake-list">${workouts.map(sample => {
      const calories = workoutCalories(sample);
      return `<li><strong>${escapeHtml(workoutName(sample))}</strong><span>${[escapeHtml(time.format(sample.start)), sample.value === null ? "" : amount(sample.value, "min"), calories === null ? "" : amount(calories, "kcal")].filter(Boolean).join(" · ")}</span></li>`;
    }).join("")}</ul></section>` : ""}
    ${connected && !future && missing.length ? `<p class="command-empty health-coverage">${!hasCoreReadings && !hasDetails ? "No Apple Health readings for this date." : `Not received for this date: ${missing.join(", ")}.`}</p>` : ""}
    ${hasDetails ? `<details class="extra-health" data-health-section="extra"><summary>More health data</summary>
      ${renderPhysiology(data, samples, date, now)}
      ${data.steps === null ? "" : `<dl class="command-metrics extra-health-metrics">${tile("Steps", amount(data.steps, ""))}</dl>`}
      ${hasMacros ? `${macroTotal > 0 && kcal.every(value => value !== null) ? `<div class="macro-bar" aria-label="Macro energy distribution">${kcal.map((value, i) => `<span class="macro-${i}" style="flex-grow:${value}" title="${macros[i]} ${Math.round(value! / macroTotal * 100)}%"></span>`).join("")}</div>` : ""}
        <dl class="command-metrics macro-metrics">${macros.map((name, i) => data.macros[i] === null ? "" : tile(`<i></i>${name}`, format(data.macros[i], "g"), "", `macro-key-${i}`)).join("")}</dl>` : ""}
      ${renderHeartRate(data, date, now)}
    </details>` : ""}
  </section>`;
}
