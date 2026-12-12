import { addDays, parseDateKey } from "./dates";

const heartRate = "HKQuantityTypeIdentifierHeartRate";
const dietaryEnergyConsumed = "HKQuantityTypeIdentifierDietaryEnergyConsumed";
type SampleType = typeof heartRate | typeof dietaryEnergyConsumed;
type Attributes = {
  type: string; value: string; unit: string; startDate: string; endDate: string;
  sourceName: string; sourceVersion: string; device: string; creationDate: string; uuid: string;
};

export interface HealthSample {
  id: string;
  start: number;
  value: number;
  attributes: Attributes & { type: SampleType };
  metadata: Array<[string, string]>;
  importedAt: string;
}

const attributeNames = [
  "type", "value", "unit", "startDate", "endDate", "sourceName", "sourceVersion", "device", "creationDate", "uuid",
] as const;

function appleTime(value: string): number {
  const parts = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d{1,3})?) ([+-]\d\d)(\d\d)$/.exec(value);
  if (!parts) return NaN;
  const local = `${parts[1]}T${parts[2]}`;
  const utc = Date.parse(`${local}Z`);
  if (!Number.isFinite(utc) || !new Date(utc).toISOString().startsWith(local)) return NaN;
  return Date.parse(`${local}${parts[3]}:${parts[4]}`);
}

function makeSample(attributes: Attributes, metadata: HealthSample["metadata"], importedAt: string): HealthSample | null {
  const { type, value, unit, sourceName, startDate, endDate, uuid, device, creationDate } = attributes;
  if (type !== heartRate && type !== dietaryEnergyConsumed) return null;
  const start = appleTime(startDate);
  const end = appleTime(endDate);
  const quantity = Number(value);
  const supportedUnit = type === heartRate ? unit === "count/min" : ["kcal", "Cal", "kJ"].includes(unit);
  if (!supportedUnit || !sourceName.trim() || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ||
      !Number.isFinite(quantity) || quantity > Number.MAX_SAFE_INTEGER ||
      (type === heartRate && quantity === 0) ||
      !Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;

  // Apple XML exports may omit a UUID. Include creation time so two separately
  // entered nutrition records can survive even with the same source and value.
  const deviceDescription = device.replace(/<HKDevice: 0x[\da-f]+>/i, "<HKDevice>");
  const created = appleTime(creationDate);
  const id = uuid ? JSON.stringify([type, uuid]) :
    JSON.stringify([type, sourceName, deviceDescription, start, end, unit, quantity, Number.isFinite(created) ? created : creationDate]);
  return { id, start, value: unit === "kJ" ? quantity / 4.184 : quantity, attributes: { ...attributes, type }, metadata, importedAt };
}

export function parseAppleHealth(text: string, importedAt: string): { samples: HealthSample[]; skipped: number } {
  // Apple's export includes an internal DTD. Remove it before parsing and
  // reject other declarations so the browser never resolves custom entities.
  const xml = text.replace(/^(\s*(?:<\?xml[^?]*\?>\s*)?)<!DOCTYPE\s+HealthData\s*(?:\[[\s\S]*?\]\s*)?>/, "$1");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Unsupported XML declarations.");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.documentElement.tagName !== "HealthData" || document.querySelector("parsererror")) {
    throw new Error("Choose export.xml from an Apple Health export.");
  }

  const samples: HealthSample[] = [];
  let skipped = 0;
  for (const element of document.documentElement.children) {
    const type = element.getAttribute("type");
    if (element.tagName !== "Record" || (type !== heartRate && type !== dietaryEnergyConsumed)) continue;
    const attributes = Object.fromEntries(attributeNames.map(name => [name, element.getAttribute(name) ?? ""])) as Attributes;
    const metadata: HealthSample["metadata"] = [];
    for (const entry of element.children) {
      const key = entry.getAttribute("key");
      const value = entry.getAttribute("value");
      if (entry.tagName === "MetadataEntry" && key !== null && value !== null) metadata.push([key, value]);
    }
    const sample = makeSample(attributes, metadata, importedAt);
    if (sample) samples.push(sample);
    else skipped++;
  }
  return { samples, skipped };
}

export function parseHealthBackup(text: string): HealthSample[] {
  const data = JSON.parse(text);
  if (data?.format !== "routine-command-health" || data.version !== 1 || !Array.isArray(data.samples)) {
    throw new Error("Choose a Routine Command health backup.");
  }
  return data.samples.map((record: unknown) => {
    if (typeof record !== "object" || !record) throw new Error("Invalid health backup record.");
    const { attributes, metadata, importedAt } = record as Partial<HealthSample>;
    if (!attributes || !attributeNames.every(name => typeof attributes[name] === "string") ||
        typeof importedAt !== "string" || !Number.isFinite(Date.parse(importedAt)) ||
        !Array.isArray(metadata) || !metadata.every(pair =>
          Array.isArray(pair) && pair.length === 2 && pair.every(item => typeof item === "string"))) {
      throw new Error("Invalid health backup record.");
    }
    const fields = Object.fromEntries(attributeNames.map(name => [name, attributes[name]])) as Attributes;
    const sample = makeSample(fields, metadata, importedAt);
    if (!sample) throw new Error("Invalid health backup sample.");
    return sample;
  });
}

export function healthDayBounds(date: string): [number, number] {
  const start = parseDateKey(date).setHours(0, 0, 0, 0);
  const end = parseDateKey(addDays(date, 1)).setHours(0, 0, 0, 0);
  return [start, end];
}

const hour = 3_600_000;

export function summarizeHealthDay(samples: HealthSample[], date: string) {
  const [start, end] = healthDayBounds(date);
  const now = Date.now();
  const recorded = samples.filter(sample => sample.start >= start && sample.start < end && sample.start <= now);
  const heartRates = recorded.filter(sample => sample.attributes.type === heartRate);
  const dietaryEnergy = recorded.filter(sample => sample.attributes.type === dietaryEnergyConsumed);
  const sources = [...new Set(heartRates.map(sample => sample.attributes.sourceName))];
  const latest = heartRates.at(-1);
  const buckets = Array.from({ length: Math.ceil((end - start) / hour) }, (_, index) => ({
    start: start + index * hour,
    min: Infinity,
    max: -Infinity,
    sum: 0,
    count: 0,
  }));
  for (const sample of heartRates) {
    if (sample.attributes.sourceName !== latest?.attributes.sourceName) continue;
    const bucket = buckets[Math.floor((sample.start - start) / hour)]!;
    const { value } = sample;
    bucket.min = Math.min(bucket.min, value);
    bucket.max = Math.max(bucket.max, value);
    bucket.sum += value;
    bucket.count++;
  }
  return { buckets, dietaryEnergy, latest, sources };
}
