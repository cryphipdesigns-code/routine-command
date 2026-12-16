// Puls Sync v1. Store the selected reading types supported by Routine Command.
// GPS routes, profiles, and arbitrary metadata are discarded.
export const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const quantity = "HKQuantityTypeIdentifier";
const active = quantity + "ActiveEnergyBurned";
const heart = quantity + "HeartRate";
const workout = "HKWorkoutTypeIdentifier";
const sleep = "HKCategoryTypeIdentifierSleepAnalysis";
const calories = new Set([active, quantity + "BasalEnergyBurned", quantity + "DietaryEnergyConsumed"]);
const sleepStages = ["InBed", "AsleepUnspecified", "Awake", "AsleepCore", "AsleepDeep", "AsleepREM"];
const counts = ["sampleCount", "deletionCount", "routeCount", "seriesCount", "aggregateCount", "activitySummaryCount", "profileCount"];
const wrappers = ["", "deleted", "route", "series", "aggregate", "activitySummary", "profile"];
const validNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const time = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value !== 0 && value >= -62135596800000 && value <= 253402300799999 ? new Date(value).toISOString() : null;
const label = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 196) : "";

export class BatchError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function batchText(request: Request) {
  const encoding = request.headers.get("Content-Encoding")?.toLowerCase() || "identity";
  if (!request.body || !["gzip", "identity"].includes(encoding)) throw new BatchError(400, "Invalid request encoding");
  const stream = encoding === "gzip" ? request.body.pipeThrough(new DecompressionStream("gzip")) : request.body;
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 12 * 1024 * 1024) throw new BatchError(413, "Batch too large; select only the Routine Command readings");
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } catch (error) {
    if (error instanceof BatchError) throw error;
    throw new BatchError(400, "Could not decode Apple Health batch");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function readPulsBatch(request: Request) {
  const version = request.headers.get("X-Puls-Protocol");
  if (version !== null && version !== "1") throw new BatchError(400, "unsupported protocol version");
  const text = await batchText(request);
  const lines = text.split("\n").filter(line => line.trim());
  const json = (line?: string): Record<string, unknown> => {
    try {
      const object = JSON.parse(line ?? "");
      if (object && typeof object === "object" && !Array.isArray(object)) return object;
    } catch { /* A fixed error never echoes a health record. */ }
    throw new BatchError(400, "Invalid batch record");
  };
  const header = json(lines[0]);
  if (header.schemaVersion !== undefined && header.schemaVersion !== 1) throw new BatchError(400, "unsupported protocol version");
  const expected = counts.map((key, index) => header[key] ?? (index > 1 ? 0 : null));
  if (typeof header.batchID !== "string" || !uuid.test(header.batchID) || expected.some(value => !validNumber(value) || !Number.isInteger(value)) ||
      (expected as number[]).reduce((sum, n) => sum + n, 1) !== lines.length || Number(header.profileCount ?? 0) > 1) {
    throw new BatchError(400, "Invalid batch header or record count");
  }

  let index = 1;
  const rows: { id: string; starts_at: string; reading: Record<string, string> }[] = [];
  const deleted: string[] = [];
  for (let group = 0; group < expected.length; group++) {
    for (let i = 0; i < Number(expected[group]); i++) {
      const raw = json(lines[index++]);
      if (group) {
        const entry = raw[wrappers[group]!] as Record<string, unknown> | undefined;
        if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(raw).length !== 1) throw new BatchError(400, "Invalid batch record order");
        if (group === 1) {
          if (typeof entry.uuid !== "string" || !uuid.test(entry.uuid) || typeof entry.type !== "string") throw new BatchError(400, "Invalid sample deletion");
          if (calories.has(entry.type) || entry.type === heart || entry.type === sleep || entry.type === workout) deleted.push(entry.uuid.toLowerCase());
        }
        continue;
      }
      const { uuid: id, type, kind } = raw;
      const start = time(raw.start);
      const end = raw.end == null || raw.end === 0 ? start : time(raw.end);
      if (typeof id !== "string" || !uuid.test(id) || typeof type !== "string" || !start || !end || end < start ||
          !["quantity", "category", "workout", "heartbeatSeries", "ecg", "stateOfMind", "medicationDose"].includes(String(kind))) {
        throw new BatchError(400, "Invalid sample identity, type or timestamp");
      }
      const attributes: Record<string, string> = { type, uuid: id.toLowerCase(), startDate: start, endDate: end,
        sourceName: label(raw.sourceName) || label(raw.sourceBundleID) || "Apple Health", device: label(raw.device) };
      const unit = calories.has(type) ? "kcal" : type === heart ? "count/min" : null;
      if (unit && kind === "quantity" && validNumber(raw.value) && raw.unit === unit) {
        attributes.value = String(raw.value);
        attributes.unit = unit;
      } else if (type === sleep && kind === "category" && start < end && typeof raw.category === "number" && sleepStages[raw.category]) {
        attributes.value = "HKCategoryValueSleepAnalysis" + sleepStages[raw.category];
      } else if (type === workout && kind === "workout" && start < end) {
        const details = raw.workout as { activityType?: unknown; duration?: unknown; totalEnergyKcal?: unknown; statistics?: Record<string, unknown>; statisticsDetail?: Record<string, { sum?: unknown }> } | undefined;
        const activity = label(details?.activityType);
        if (!activity || !validNumber(details?.duration)) continue;
        attributes.workoutActivityType = activity.split("_").filter(Boolean).map(part => part[0]!.toUpperCase() + part.slice(1)).join(" ");
        attributes.duration = String(details.duration);
        attributes.durationUnit = "s";
        const energy = details.statisticsDetail?.[active]?.sum ?? details.totalEnergyKcal ?? details.statistics?.[active];
        if (validNumber(energy)) {
          attributes.totalEnergyBurned = String(energy);
          attributes.totalEnergyBurnedUnit = "kcal";
        }
      } else continue;
      rows.push({ id: id.toLowerCase(), starts_at: start, reading: attributes });
    }
  }
  return { rows, deleted };
}
