import { summarizeHealthDay, type HealthSample } from "../domain/health";
import { escapeHtml, icon } from "../ui";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const hour = new Intl.DateTimeFormat(undefined, { hour: "numeric" });

export function renderHealthSettings(lastImport: string | null, busy: boolean, message: string) {
  const disabled = busy ? "disabled" : "";
  return `
    <div class="section-heading"><h2>Apple Health</h2></div>
    <p class="settings-note">In Health, tap your profile and choose Export All Health Data. Unzip the export in Files and choose <strong>export.xml</strong> below. This import reads heart rate and dietary energy. Samples stay in this browser.</p>
    <div class="button-stack">
      <button class="secondary-button wide" data-action="import-health" ${disabled}>${icon("upload", 18)} Import Apple Health XML</button>
      <input id="appleHealthFile" type="file" accept=".xml,application/xml,text/xml" hidden />
      <button class="secondary-button wide" data-action="restore-health" ${disabled}>${icon("upload", 18)} Restore health backup</button>
      <input id="healthBackupFile" type="file" accept=".json,application/json" hidden />
      ${lastImport ? `
        <button class="secondary-button wide" data-action="export-health" ${disabled}>${icon("download", 18)} Export health backup</button>
        <button class="danger-button" data-action="clear-health" ${disabled}>Delete health history</button>
      ` : ""}
    </div>
    <p class="settings-note">${lastImport ? `Last file import ${escapeHtml(new Date(lastImport).toLocaleString())}` : "Choose a file to import or restore health history."}</p>
    <p class="health-message" role="status">${escapeHtml(message)}</p>
  `;
}

export function renderHealthDay(samples: HealthSample[], date: string) {
  const { buckets, latest, dietaryEnergy, sources } = summarizeHealthDay(samples, date);
  const recordedHours = buckets.filter(bucket => bucket.count > 0);
  const upper = recordedHours.reduce((max, bucket) => Math.max(max, Math.ceil(bucket.max / 40) * 40), 240);
  const intervalTime = buckets.length === 24 ? hour : new Intl.DateTimeFormat(undefined, {
    hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
  });

  return `
    <div class="section-heading"><h2>Apple Health</h2></div>
    <div class="health-day">
      <section aria-label="Heart rate">
        <h3>Heart rate</h3>
        ${latest ? `
          <p class="health-reading"><strong>${number.format(latest.value)} bpm</strong><span>Latest recorded at ${escapeHtml(time.format(latest.start))} · ${escapeHtml(latest.attributes.sourceName)}</span></p>
          <div class="health-chart" aria-hidden="true">
            <div class="health-chart-scale"><span>${upper}</span><span>${Math.round(upper * 2 / 3)}</span><span>${Math.round(upper / 3)}</span><span>0</span></div>
            <div class="health-chart-plot" style="--hours: ${buckets.length}">
              ${buckets.map(bucket => bucket.count ? `
                <div class="health-chart-hour" style="--low: ${bucket.min / upper * 100}%; --high: ${bucket.max / upper * 100}%; --mean: ${bucket.sum / bucket.count / upper * 100}%"><i></i><b></b></div>
              ` : "<div></div>").join("")}
            </div>
            <div class="health-chart-times">${[0, 6, 12, 18].map(index => `<span style="left: ${index / buckets.length * 100}%">${escapeHtml(hour.format(buckets[index]!.start))}</span>`).join("")}</div>
          </div>
          <details>
            <summary>Hourly ranges${sources.length > 1 ? " from the latest source" : ""}</summary>
            <table class="health-hour-table">
              <caption>Heart rate in bpm</caption>
              <thead><tr><th scope="col">Hour starting</th><th scope="col">Min</th><th scope="col">Max</th><th scope="col">Avg</th><th scope="col">Samples</th></tr></thead>
              <tbody>${recordedHours.map(bucket => `
                <tr><th scope="row">${escapeHtml(intervalTime.format(bucket.start))}</th>
                  <td>${number.format(bucket.min)}</td><td>${number.format(bucket.max)}</td>
                  <td>${number.format(bucket.sum / bucket.count)}</td><td>${bucket.count}</td></tr>
              `).join("")}</tbody>
            </table>
          </details>
        ` : '<p class="settings-note">No heart rate readings for this date.</p>'}
      </section>
      <section aria-label="Dietary energy">
        <h3>Dietary energy</h3>
        ${dietaryEnergy.length ? `
          <p class="settings-note">Source timestamps may differ from meal times.</p>
          <details>
            <summary>${dietaryEnergy.length} recorded ${dietaryEnergy.length === 1 ? "entry" : "entries"}</summary>
            ${dietaryEnergy.length > 5 ? '<p class="settings-note">Showing the 5 most recent entries. Export a health backup for the full record.</p>' : ""}
            <ul class="health-intake-list">${dietaryEnergy.slice(-5).reverse().map(sample => `
              <li><strong>${number.format(sample.value)} kcal</strong><span>${escapeHtml(time.format(sample.start))} · ${escapeHtml(sample.attributes.sourceName)}</span></li>
            `).join("")}</ul>
          </details>
        ` : '<p class="settings-note">No dietary energy entries for this date.</p>'}
      </section>
    </div>
  `;
}
