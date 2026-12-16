import { SaxesParser } from "saxes";
import { dayTimeline, hour, minute } from "./operating";
import { toDateKey } from "./dates";

const quantity = "HKQuantityTypeIdentifier";
export const metric = {
  heart: quantity + "HeartRate", restingHeart: quantity + "RestingHeartRate",
  hrv: quantity + "HeartRateVariabilitySDNN", sleep: "HKCategoryTypeIdentifierSleepAnalysis",
  steps: quantity + "StepCount", active: quantity + "ActiveEnergyBurned", resting: quantity + "BasalEnergyBurned",
  intake: quantity + "DietaryEnergyConsumed", protein: quantity + "DietaryProtein",
  carbs: quantity + "DietaryCarbohydrates", fat: quantity + "DietaryFatTotal",
  workout: "HKWorkoutTypeIdentifier",
};
const rateTypes = [metric.heart, metric.restingHeart, quantity + "RespiratoryRate"];
const energyTypes = [metric.active, metric.resting, metric.intake];
const optionalTypes = [quantity + "OxygenSaturation", quantity + "BodyMass", quantity + "AppleExerciseTime"];
const dietaryType = /^HKQuantityTypeIdentifierDietary[A-Za-z]+$/;

type Attributes = Record<string, string>;
type Metadata = Array<[string, string]>;
type WorkoutDetail = { name: string; attributes: Attributes };

export interface HealthSample {
  id: string;
  start: number;
  end?: number;
  value: number | null;
  attributes: Attributes;
  metadata: Metadata;
  workoutDetails?: WorkoutDetail[];
  importedAt: string;
}

export function healthTime(value: string): number {
  const iso = value.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d{1,3})?) ([+-]\d\d)(\d\d)$/, "$1T$2$3:$4");
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?)(?:Z|[+-]\d\d:\d\d)$/.exec(iso);
  if (!parts) return NaN;
  const local = Date.parse(parts[1] + "Z");
  if (!Number.isFinite(local) || !new Date(local).toISOString().startsWith(parts[1]!)) return NaN;
  return Date.parse(iso);
}

function supported(type: string): boolean {
  return Object.values(metric).includes(type) || rateTypes.includes(type) || optionalTypes.includes(type) || dietaryType.test(type);
}

function number(value = ""): number | null {
  if (!/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return null;
  const result = Number(value);
  return Number.isFinite(result) && result <= Number.MAX_SAFE_INTEGER ? result : null;
}

export function makeHealthSample(attributes: Attributes, metadata: Metadata, importedAt: string, workoutDetails?: WorkoutDetail[]): HealthSample | null {
  const { type = "", unit = "", sourceName = "", startDate = "", endDate = "", uuid = "", device = "", creationDate = "" } = attributes;
  if (!supported(type)) return null;
  const start = healthTime(startDate);
  const end = healthTime(endDate);
  if (!sourceName.trim() || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  let raw: string | number | null = number(attributes.value);
  let value = raw;
  if (type === metric.sleep) {
    if (!attributes.value || end <= start) return null;
    raw = attributes.value;
    value = null;
  } else if (type === metric.workout) {
    if (!attributes.workoutActivityType || end <= start) return null;
    const duration = number(attributes.duration);
    const factor = attributes.durationUnit === "min" ? 1 : attributes.durationUnit === "s" ? 1 / 60 : attributes.durationUnit === "hr" ? 60 : null;
    raw = attributes.workoutActivityType;
    value = duration === null || factor === null ? null : duration * factor;
  } else {
    if (typeof raw !== "number") return null;
    value = raw;
    if (rateTypes.includes(type) && (![ "count/min", "bpm" ].includes(unit) || raw === 0)) return null;
    if (type === metric.steps && unit !== "count") return null;
    if (type === metric.hrv) {
      if (unit === "s") value *= 1000;
      else if (unit !== "ms") return null;
    }
    if (energyTypes.includes(type)) {
      if (unit === "kJ") value /= 4.184;
      else if (unit === "J") value /= 4184;
      else if (unit !== "kcal" && unit !== "Cal") return null;
    }
    if ([metric.protein, metric.carbs, metric.fat].includes(type)) {
      if (unit === "mg") value /= 1000;
      else if (unit === "kg") value *= 1000;
      else if (unit !== "g") return null;
    }
    if (!unit) return null;
  }
  const deviceDescription = device.replace(/<HKDevice: 0x[\da-f]+>/i, "<HKDevice>");
  const created = healthTime(creationDate);
  const fallback = [type, sourceName, deviceDescription, start, end, unit, raw, Number.isFinite(created) ? created : creationDate];
  const id = JSON.stringify(uuid ? [type, uuid] : fallback);
  return { id, start, end, value: typeof value === "number" ? value : null, attributes, metadata, importedAt, workoutDetails };
}

// SAX keeps irrelevant data outside the browser heap while preserving records
// and metadata we actually import. Saxes does not resolve external entities.
export function appleHealthParser(importedAt: string) {
  const result = { samples: [] as HealthSample[], skipped: 0 };
  const parser = new SaxesParser();
  let depth = 0;
  let current: { attributes: Attributes; metadata: Metadata; workoutDetails: WorkoutDetail[] } | null = null;
  parser.on("opentag", ({ name, attributes }) => {
    depth++;
    if (depth === 1 && name !== "HealthData") throw new Error("Expected Apple Health XML.");
    if (depth === 2 && (name === "Workout" || (name === "Record" && supported(attributes.type ?? "")))) {
      current = { attributes: name === "Workout" ? { ...attributes, type: metric.workout } : { ...attributes }, metadata: [], workoutDetails: [] };
    } else if (depth === 3 && current) {
      if (name === "MetadataEntry" && attributes.key !== undefined && attributes.value !== undefined) {
        current.metadata.push([attributes.key, attributes.value]);
      } else if (name === "WorkoutStatistics" || name === "WorkoutEvent" || name === "WorkoutActivity") {
        current.workoutDetails.push({ name, attributes: { ...attributes } });
      }
    }
  });
  parser.on("closetag", () => {
    if (depth-- !== 2 || !current) return;
    const { attributes, metadata, workoutDetails } = current;
    const sample = makeHealthSample(attributes, metadata, importedAt, workoutDetails.length ? workoutDetails : undefined);
    if (sample) result.samples.push(sample);
    else result.skipped++;
    current = null;
  });
  return { write: (chunk: string) => { parser.write(chunk); }, finish: () => { parser.close(); return result; } };
}

export async function parseAppleHealth(file: Blob, importedAt: string) {
  const parser = appleHealthParser(importedAt);
  const text = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  try {
    for (;;) {
      const chunk = await text.read();
      if (chunk.done) break;
      parser.write(chunk.value);
    }
    return parser.finish();
  } finally {
    await text.cancel().catch(() => {});
    text.releaseLock();
  }
}

export async function parseAppleHealthExport(file: File, importedAt: string) {
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (header[0] !== 0x50 || header[1] !== 0x4b) return parseAppleHealth(file, importedAt);

  const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
  const archive = new ZipReader(new BlobReader(file));
  try {
    const entries = (await archive.getEntries()).filter(entry =>
      !entry.directory && /^(?:[^/]+\/)?export\.xml$/.test(entry.filename));
    const entry = entries[0];
    if (entries.length !== 1 || !entry || entry.directory) throw new Error("Expected one Apple Health export.xml in the archive.");
    const parser = appleHealthParser(importedAt);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    // Only inflate Health's XML entry. GPS routes, clinical files and any
    // other entries in the export archive never enter the health importer.
    await entry.getData(new WritableStream<Uint8Array>({
      write: chunk => parser.write(decoder.decode(chunk, { stream: true })),
    }), { checkSignature: true, useWebWorkers: false });
    parser.write(decoder.decode());
    return parser.finish();
  } finally {
    await archive.close();
  }
}

function stringRecord(input: unknown): input is Attributes {
  return !!input && typeof input === "object" && !Array.isArray(input) &&
    Object.values(input).every(value => typeof value === "string");
}

export function parseHealthJson(text: string, importedAt: string, shortcutOnly = false): HealthSample[] {
  const data = JSON.parse(text);
  if (!["routine-command-health", "routine-command-health-transfer"].includes(data?.format) ||
    data.version !== 1 || !Array.isArray(data.samples)) throw new Error("Expected a health backup or transfer.");
  const transfer = data.format === "routine-command-health-transfer";
  if (shortcutOnly && !transfer) throw new Error("Expected a Shortcut transfer.");
  return data.samples.map((input: unknown, index: number) => {
    const invalidRecord = () => new Error(transfer
      ? `Check reading ${index + 1} in the Shortcut. Use a mapped type, a source, and dates with a time zone. Energy readings also need a number and a unit.`
      : "Invalid health record.");
    if (!input || typeof input !== "object") throw invalidRecord();
    const record = input as Partial<HealthSample>;
    const rawAttributes = transfer ? record.attributes ?? input : record.attributes;
    // Shortcuts dictionaries emit measurements as JSON numbers or text.
    const attributes = transfer && rawAttributes && typeof rawAttributes === "object" && !Array.isArray(rawAttributes)
      ? Object.fromEntries(Object.entries(rawAttributes).map(([key, value]) => [key, typeof value === "number" ? String(value) : value]))
      : rawAttributes;
    const metadata = record.metadata ?? [];
    const timestamp = transfer ? importedAt : record.importedAt;
    const details = record.workoutDetails;
    if (!stringRecord(attributes) || typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp)) ||
      !Array.isArray(metadata) || !metadata.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === "string")) ||
      (details !== undefined && (!Array.isArray(details) || !details.every(detail => detail && typeof detail.name === "string" && stringRecord(detail.attributes))))) {
      throw invalidRecord();
    }
    const sample = makeHealthSample(attributes, metadata, timestamp, details);
    if (!sample) throw invalidRecord();
    return sample;
  });
}

function singleCalorieAmount(text: string): number | null {
  const match = /^(?:(?:today[’']?s\s+)?(?:total\s+)?calories(?:\s+consumed)?\s*[:=]\s*)?(\d+(?:\.\d+)?|\d{1,3}(?:[,\u00a0\u202f ]\d{3})+(?:\.\d+)?)(?:[ \t]*(?:kcal|calories|cal))?$/i.exec(text.trim());
  return number(match?.[1]?.replace(/[,\s]/g, ""));
}

export function plainShortcutCalories(text: string): { total: number; count: number } | null {
  const single = singleCalorieAmount(text);
  if (single !== null) return { total: single, count: 1 };

  const input = text.trim();
  let entries: unknown[];
  if (input.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(input);
      if (!Array.isArray(parsed)) return null;
      entries = parsed;
    } catch {
      return null;
    }
  } else {
    // Keep thousands separators within a number. Shortcuts can separate its
    // values by spaces or line breaks, and may include the kcal unit on each.
    entries = input.replace(/\s+(kcal|calories|cal)\b/gi, "$1")
      .split(/[\s;]+|,(?!\d{3}(?:[.,\s;]|$))/).filter(Boolean);
  }
  if (entries.length < 2) return null;
  let total = 0;
  for (const entry of entries) {
    if (typeof entry !== "number" && typeof entry !== "string") return null;
    const amount = singleCalorieAmount(String(entry));
    if (amount === null) return null;
    total += amount;
  }
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER / 100) return null;
  return { total: Math.round(total * 100) / 100, count: entries.length };
}

export function parseShortcutCalorieTotal(text: string, importedAt: string, dateForPlainTotal?: string): HealthSample | null {
  const parts = /^RC Calories\|([^|]+)\|([\s\S]*)$/i.exec(text);
  if (!parts && !dateForPlainTotal && !/^RC Calories\|/i.test(text)) return null;
  const date = parts?.[1] ?? dateForPlainTotal;
  const calories = plainShortcutCalories(parts?.[2] ?? text);
  const invalid = () => new Error("Use RC Calories|YYYY-MM-DD|total in the Shortcut’s Text action. The result must be a calorie total or a list of kcal entries.");
  if (!calories && !/^RC Calories\|/i.test(text)) return null;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !calories) throw invalid();
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date) throw invalid();
  const { start, end } = dayTimeline(date);
  const asOf = Date.parse(importedAt);
  if (!Number.isFinite(asOf) || start > asOf) throw invalid();
  const sample = makeHealthSample({
    type: metric.intake,
    sourceName: "iPhone Shortcut",
    startDate: new Date(start).toISOString(),
    endDate: new Date(Math.min(end - 1, asOf)).toISOString(),
    value: String(calories.total),
    unit: "kcal",
    uuid: `routine-command-shortcut-calories:${date}`,
    modifiedDate: importedAt,
    shortcutCalorieDate: date,
  }, [], importedAt);
  if (!sample) throw invalid();
  return sample;
}

export const sampleEnd = (sample: HealthSample) => sample.end ?? healthTime(sample.attributes.endDate ?? "");
export const sampleSource = (sample: HealthSample) => sample.attributes.sourceName ?? "Unknown source";
export const sourceKey = (sample: HealthSample) => sampleSource(sample) + "\u0000" +
  (sample.attributes.device ?? "").replace(/<HKDevice: 0x[\da-f]+>/i, "<HKDevice>");

// The export XML often omits UUIDs and has only second precision. Do not add
// the same readings from both routes: prefer sync per recorded day/type.
export function combineHealthReadings(local: HealthSample[], synced: HealthSample[]): HealthSample[] {
  if (!synced.length) return local;
  const key = (sample: HealthSample) => `${sample.attributes.type}:${toDateKey(new Date(sample.start))}`;
  const covered = new Set(synced.map(key));
  return [...local.filter(sample => !covered.has(key(sample))), ...synced];
}

export function sourceRevision(sample: HealthSample): number {
  const date = healthTime(sample.attributes.modifiedDate ?? "");
  return Number.isFinite(date) ? date : -Infinity;
}

function bySource(records: HealthSample[]) {
  const sources = new Map<string, HealthSample[]>();
  for (const sample of records) {
    const key = sourceKey(sample);
    const group = sources.get(key);
    if (group) group.push(sample);
    else sources.set(key, [sample]);
  }
  return sources;
}

// Prefer one device per cumulative metric. Within each device give finer
// intervals priority, then prorate only the part of a coarser interval left.
function cumulative(records: HealthSample[], start: number, end: number) {
  const intervals = records.filter(sample => sampleEnd(sample) > sample.start)
    .sort((a, b) => (sampleEnd(a) - a.start) - (sampleEnd(b) - b.start) || a.start - b.start);
  const occupied: Array<[number, number]> = [];
  let covered = 0;
  let total = 0;
  let used = 0;
  for (const sample of intervals) {
    const lo = Math.max(start, sample.start);
    const hi = Math.min(end, sampleEnd(sample));
    if (hi <= lo || sample.value === null) continue;
    let uncovered = hi - lo;
    for (const [a, b] of occupied) {
      if (a >= hi) break;
      uncovered -= Math.max(0, Math.min(hi, b) - Math.max(lo, a));
    }
    if (uncovered <= 0) continue;
    covered += uncovered;
    used++;
    total += sample.value * uncovered / (sampleEnd(sample) - sample.start);
    let left = lo, right = hi;
    let index = occupied.findIndex(([, stop]) => stop >= left);
    if (index < 0) index = occupied.length;
    let deleteCount = 0;
    for (let i = index; i < occupied.length && occupied[i]![0] <= right; i++) {
      left = Math.min(left, occupied[i]![0]);
      right = Math.max(right, occupied[i]![1]);
      deleteCount++;
    }
    occupied.splice(index, deleteCount, [left, right]);
  }
  const pointTimes = new Set<number>();
  for (const sample of records) {
    if (sample.value === null || sample.start < start || sample.start >= end || sampleEnd(sample) !== sample.start ||
      pointTimes.has(sample.start) || occupied.some(([lo, hi]) => sample.start >= lo && sample.start < hi)) continue;
    pointTimes.add(sample.start);
    used++;
    total += sample.value;
  }
  return { value: used ? total : null, covered };
}

function bestCumulative(records: HealthSample[], start: number, end: number) {
  return [...bySource(records).values()].map(source => cumulative(source, start, end))
    .sort((a, b) => b.covered - a.covered || (b.value ?? -1) - (a.value ?? -1))[0]?.value ?? null;
}

function sleepForDay(records: HealthSample[], start: number, end: number) {
  const totals = [...bySource(records)].map(([key, source]) => {
    const asleep = source.filter(record => {
      const stage = (record.attributes.value ?? "").replace(/^HKCategoryValueSleepAnalysis/i, "").replace(/[\s()]+/g, "");
      return /^(?:asleep(?:unspecified|core|deep|rem)?|core|deep|rem|[1345])$/i.test(stage);
    })
      .sort((a, b) => a.start - b.start);
    const sessions: Array<{ start: number; end: number; asleep: number }> = [];
    for (const record of asleep) {
      const stop = sampleEnd(record);
      const last = sessions.at(-1);
      if (!last || record.start - last.end > 2 * hour) sessions.push({ start: record.start, end: stop, asleep: stop - record.start });
      else if (stop > last.end) {
        last.asleep += stop - Math.max(last.end, record.start);
        last.end = stop;
      }
    }
    const finished = sessions.filter(session => session.end > start && session.end <= end);
    const minutes = finished.reduce((total, session) => total + session.asleep / minute, 0);
    const main = finished.sort((a, b) => b.asleep - a.asleep)[0];
    return { key, minutes, main };
  });
  return totals.filter(total => total.minutes > 0).sort((a, b) => b.minutes - a.minutes)[0];
}

export function workoutCalories(workout: HealthSample): number | null {
  const statistics = workout.workoutDetails?.find(detail =>
    detail.name === "WorkoutStatistics" && detail.attributes.type === metric.active);
  const amount = statistics?.attributes.sum ?? workout.attributes.totalEnergyBurned;
  const unit = statistics?.attributes.unit ?? workout.attributes.totalEnergyBurnedUnit;
  const value = number(amount);
  if (value === null) return null;
  if (unit === "kJ") return value / 4.184;
  if (unit === "J") return value / 4184;
  return unit === "kcal" || unit === "Cal" ? value : null;
}

export function summarizeHealthDay(samples: HealthSample[], date: string, now = Date.now()) {
  const { start, end } = dayTimeline(date);
  const cutoff = Math.min(end, now);
  const byType = (type: string) => samples.filter(sample => sample.attributes.type === type && sample.start <= cutoff)
    .sort((a, b) => a.start - b.start);
  const during = (records: HealthSample[]) => records.filter(record => record.start >= start && record.start < end);
  const readings = during(byType(metric.heart));
  const heartRates = [...new Map(readings.map(sample =>
    [JSON.stringify([sample.start, sample.value, sampleSource(sample)]), sample])).values()];
  const latest = heartRates.at(-1);
  const buckets = Array.from({ length: Math.ceil((end - start) / hour) }, (_, index) => ({
    start: start + index * hour, end: Math.min(end, start + (index + 1) * hour),
    min: Infinity, max: -Infinity, sum: 0, count: 0,
  }));
  for (const sample of heartRates) {
    if (sampleSource(sample) !== sampleSource(latest!) || sample.value === null) continue;
    const bucket = buckets[Math.floor((sample.start - start) / hour)]!;
    bucket.min = Math.min(bucket.min, sample.value);
    bucket.max = Math.max(bucket.max, sample.value);
    bucket.sum += sample.value;
    bucket.count++;
  }
  const dietTypes = [metric.intake, metric.protein, metric.carbs, metric.fat];
  const dietaryRecords = dietTypes.flatMap(type => during(byType(type))).filter(record => sampleEnd(record) <= cutoff);
  const shortcutTotal = dietaryRecords.find(record => record.attributes.shortcutCalorieDate === date);
  const dietSources = [...bySource(dietaryRecords.filter(record => !record.attributes.shortcutCalorieDate)).values()];
  const diet = (dietSources.sort((a, b) =>
    b.filter(item => item.attributes.type === metric.intake).length -
    a.filter(item => item.attributes.type === metric.intake).length || b.length - a.length)[0] ?? []);
  const dietary = (type: string) => {
    const items = diet.filter(item => item.attributes.type === type && item.value !== null);
    if (!items.length) return null;
    if (items.some((item, index) => items.slice(index + 1).some(other =>
      Math.max(item.start, other.start) < Math.min(sampleEnd(item), sampleEnd(other))))) return null;
    return items.reduce((total, item) => total + item.value!, 0);
  };
  const recordedIntake = diet.filter(item => item.attributes.type === metric.intake);
  const shortcutCalories = recordedIntake.length ? undefined : shortcutTotal;
  const intake = shortcutCalories?.value ?? dietary(metric.intake);
  const basal = bySource(byType(metric.resting));
  const active = bySource(byType(metric.active));
  const energy = [...basal].flatMap(([key, records]) => {
    const through = records.reduce((latest, record) => Math.max(latest, Math.min(cutoff, sampleEnd(record))), start);
    const rest = cumulative(records, start, through);
    const motion = cumulative(active.get(key) ?? [], start, through);
    if (rest.value === null || motion.value === null || through <= start || rest.covered / (through - start) < 0.95) return [];
    return [{ value: rest.value + motion.value, through }];
  }).sort((a, b) => b.through - a.through)[0];
  const comparableEnergy = energy && (now < end || energy.through - start >= 0.95 * (end - start)) ? energy : null;
  const expended = comparableEnergy?.value ?? null;
  const dietaryEnergy = shortcutCalories ? [shortcutCalories] : recordedIntake;
  const workoutRecords = byType(metric.workout);
  const workoutsBySession = new Map<string, HealthSample>();
  for (const workout of during(workoutRecords)) {
    if (sampleEnd(workout) > now) continue;
    const activity = workoutName(workout).toLowerCase();
    const key = JSON.stringify([workout.start, sampleEnd(workout), activity]);
    const existing = workoutsBySession.get(key);
    if (!existing || (workoutCalories(existing) === null && workoutCalories(workout) !== null)) {
      workoutsBySession.set(key, workout);
    }
  }
  const workouts = [...workoutsBySession.values()];
  const activeCalories = bestCumulative(byType(metric.active), start, cutoff);
  const steps = bestCumulative(byType(metric.steps), start, cutoff);
  const exercise = bestCumulative(workoutRecords.filter(item => item.start < cutoff && sampleEnd(item) > start), start, cutoff);
  const hrv = during(byType(metric.hrv)).at(-1);
  const sleep = sleepForDay(byType(metric.sleep), start, cutoff);
  return {
    latest, buckets, sources: [...new Set(heartRates.map(sampleSource))],
    sleep: sleep?.minutes ?? null,
    sleepSource: sleep?.key,
    sleepStart: sleep?.main?.start ?? null,
    wakeTime: sleep?.main?.end ?? null,
    restingHeart: during(byType(metric.restingHeart)).at(-1),
    hrv,
    hrvMethod: hrv?.metadata.some(([key, value]) => /method/i.test(key) && /rmssd/i.test(value)) ? "RMSSD" : "SDNN",
    intake, expended, burnThrough: energy?.value ?? null, expendedThrough: energy?.through ?? null, active: activeCalories,
    balance: !comparableEnergy || intake === null || dietaryEnergy.some(item => sampleEnd(item) > comparableEnergy.through)
      ? null : intake - comparableEnergy.value,
    macros: [dietary(metric.protein), dietary(metric.carbs), dietary(metric.fat)],
    dietaryEnergy,
    dietSource: shortcutCalories ? sampleSource(shortcutCalories) : diet[0] && sampleSource(diet[0]),
    steps, exercise, workouts,
    partial: now < end,
  };
}

export type HealthDay = ReturnType<typeof summarizeHealthDay>;

export const localHealthTime = (timestamp: number | null) => {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

export function workoutName(sample: HealthSample) {
  return (sample.attributes.workoutActivityType ?? "Workout").replace(/^HKWorkoutActivityType/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
}
