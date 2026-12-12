import { SaxesParser } from "saxes";
import { dayTimeline, hour, minute } from "./operating";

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
  return data.samples.map((input: unknown) => {
    if (!input || typeof input !== "object") throw new Error("Invalid health record.");
    const record = input as Partial<HealthSample>;
    const attributes = transfer ? record.attributes ?? input : record.attributes;
    const metadata = record.metadata ?? [];
    const timestamp = transfer ? importedAt : record.importedAt;
    const details = record.workoutDetails;
    if (!stringRecord(attributes) || typeof timestamp !== "string" || !Number.isFinite(Date.parse(timestamp)) ||
      !Array.isArray(metadata) || !metadata.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === "string")) ||
      (details !== undefined && (!Array.isArray(details) || !details.every(detail => detail && typeof detail.name === "string" && stringRecord(detail.attributes))))) {
      throw new Error("Invalid health record.");
    }
    const sample = makeHealthSample(attributes, metadata, timestamp, details);
    if (!sample) throw new Error("Unsupported health record.");
    return sample;
  });
}

export const sampleEnd = (sample: HealthSample) => sample.end ?? healthTime(sample.attributes.endDate ?? "");
export const sampleSource = (sample: HealthSample) => sample.attributes.sourceName ?? "Unknown source";
export const sourceKey = (sample: HealthSample) => sampleSource(sample) + "\u0000" +
  (sample.attributes.device ?? "").replace(/<HKDevice: 0x[\da-f]+>/i, "<HKDevice>");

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
    const asleep = source.filter(record => /(?:Asleep(?:Unspecified|Core|Deep|REM)?|^[1345]$)$/.test(record.attributes.value ?? ""))
      .sort((a, b) => a.start - b.start);
    const sessions: Array<{ start: number; end: number; asleep: number }> = [];
    for (const record of asleep) {
      const stop = sampleEnd(record);
      if (stop > end) continue;
      const last = sessions.at(-1);
      if (!last || record.start - last.end > 2 * hour) sessions.push({ start: record.start, end: stop, asleep: stop - record.start });
      else if (stop > last.end) {
        last.asleep += stop - Math.max(last.end, record.start);
        last.end = stop;
      }
    }
    const minutes = sessions.filter(session => session.end > start && session.end <= end)
      .reduce((total, session) => total + session.asleep / minute, 0);
    return { key, minutes };
  });
  return totals.filter(total => total.minutes > 0).sort((a, b) => b.minutes - a.minutes)[0];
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
  const dietSources = [...bySource(dietTypes.flatMap(type => during(byType(type)))
    .filter(record => sampleEnd(record) <= cutoff)).values()];
  const diet = (dietSources.sort((a, b) => b.length - a.length)[0] ?? []);
  const dietary = (type: string) => {
    const items = diet.filter(item => item.attributes.type === type && item.value !== null);
    if (!items.length) return null;
    if (items.some((item, index) => items.slice(index + 1).some(other =>
      Math.max(item.start, other.start) < Math.min(sampleEnd(item), sampleEnd(other))))) return null;
    return items.reduce((total, item) => total + item.value!, 0);
  };
  const intake = dietary(metric.intake);
  const basal = bySource(byType(metric.resting));
  const active = bySource(byType(metric.active));
  const energy = [...basal].flatMap(([key, records]) => {
    const rest = cumulative(records, start, cutoff);
    const motion = cumulative(active.get(key) ?? [], start, cutoff);
    return rest.value !== null && motion.value !== null ? [{ rest, motion }] : [];
  }).sort((a, b) => b.rest.covered - a.rest.covered)[0];
  const expended = energy && cutoff > start && energy.rest.covered / (cutoff - start) >= 0.95 ?
    energy.rest.value! + energy.motion.value! : null;
  const workouts = byType(metric.workout).filter(item => item.start < cutoff && sampleEnd(item) > start);
  const steps = bestCumulative(byType(metric.steps), start, cutoff);
  const exercise = bestCumulative(workouts, start, cutoff);
  const hrv = during(byType(metric.hrv)).at(-1);
  const sleep = sleepForDay(byType(metric.sleep), start, cutoff);
  return {
    latest, buckets, sources: [...new Set(heartRates.map(sampleSource))],
    sleep: sleep?.minutes ?? null,
    sleepSource: sleep?.key,
    restingHeart: during(byType(metric.restingHeart)).at(-1),
    hrv,
    hrvMethod: hrv?.metadata.some(([key, value]) => /method/i.test(key) && /rmssd/i.test(value)) ? "RMSSD" : "SDNN",
    intake, expended, active: energy?.motion.value ?? bestCumulative(byType(metric.active), start, cutoff),
    balance: expended === null || intake === null ? null : intake - expended,
    macros: [dietary(metric.protein), dietary(metric.carbs), dietary(metric.fat)],
    dietaryEnergy: diet.filter(item => item.attributes.type === metric.intake),
    dietSource: diet[0] && sampleSource(diet[0]),
    steps, exercise, workouts,
    partial: now < end,
  };
}
