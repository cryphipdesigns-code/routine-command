import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPulsBatch } from "../supabase/functions/routine-command-health/puls";
import { combineHealthReadings, makeHealthSample, metric, summarizeHealthDay, workoutCalories } from "../src/domain/health";

const day = "2026-12-15";
const at = (time: string, date = day) => new Date(`${date}T${time}:00`);
const id = (n: number) => `ABCDEF01-0123-4000-8000-${String(n).padStart(12, "0")}`;
const sample = (n: number, type: string, start: Date, end: Date, extra: Record<string, unknown>) => ({
  uuid: id(n), type, start: +start, end: +end, sourceName: "Watch", ...extra,
});
const header = (sampleCount: number, rest = {}) => ({ schemaVersion: 1, batchID: id(0), sampleCount, deletionCount: 0, ...rest });
const payload = (lines: object[], gzip = false) => {
  const data = lines.map(line => JSON.stringify(line)).join("\n") + "\n";
  return new Request("https://example.test/v1/batches", { method: "POST", body: gzip ? new Uint8Array(gzipSync(data)) : data,
    headers: { "Content-Encoding": gzip ? "gzip" : "identity", "X-Puls-Protocol": "1" } });
};

describe("PulsHealth Sync v1", () => {
  it("consumes a compressed phone batch, persists only needed fields, and drives the existing dashboard", async () => {
    const carbs = sample(6, metric.carbs, at("08:00"), at("08:00"), { kind: "quantity", unit: "g", value: 2 });
    const { rows, deleted } = await readPulsBatch(payload([header(7, { deletionCount: 2, routeCount: 1, profileCount: 1 }),
      sample(1, metric.sleep, at("22:30", "2026-12-14"), at("06:15"), { kind: "category", category: 3 }),
      sample(2, metric.intake, at("08:00"), at("08:00"), { kind: "quantity", value: 650, unit: "kcal", metadata: { private: true } }),
      sample(3, metric.active, at("06:30"), at("09:15"), { kind: "quantity", value: 400, unit: "kcal" }),
      sample(4, metric.resting, at("00:00"), at("09:15"), { kind: "quantity", value: 610, unit: "kcal" }),
      sample(5, metric.workout, at("07:15"), at("07:50"), { kind: "workout", workout: { activityType: "running", duration: 2100, statisticsDetail: { [metric.active]: { sum: 300 } } } }),
      carbs,
      sample(7, metric.heart, at("07:22"), at("07:23"), { kind: "quantity", value: 132, unit: "count/min" }),
      { deleted: { uuid: id(9), type: metric.intake } },
      { deleted: { uuid: id(10), type: metric.heart } },
      { route: { workoutUUID: id(5), points: [{ lat: 10, lon: 12 }] } },
      { profile: { biologicalSex: "not retained" } },
    ], true));
    expect(rows).toHaveLength(6);
    expect(deleted).toEqual([id(9).toLowerCase(), id(10).toLowerCase()]);
    expect(JSON.stringify(rows)).not.toMatch(/private|points|biologicalSex/);
    const now = at("09:30");
    const samples = rows.map(row => makeHealthSample(row.reading, [], now.toISOString())!);
    const localDuplicate = makeHealthSample({ ...rows[1]!.reading, uuid: "" }, [], now.toISOString())!;
    const data = summarizeHealthDay(combineHealthReadings([localDuplicate], samples), day, +now);
    expect(data).toMatchObject({ sleep: 465, sleepStart: +at("22:30", "2026-12-14"), wakeTime: +at("06:15"), intake: 650, expended: 1010, balance: -360, exercise: 35 });
    expect(data.latest).toMatchObject({ start: +at("07:22"), end: +at("07:23"), value: 132 });
    expect(workoutCalories(data.workouts[0]!)).toBe(300);
  });

  it("accepts a header-only probe and rejects truncated or wrong-version batches", async () => {
    await expect(readPulsBatch(payload([header(0)], true))).resolves.toEqual({ rows: [], deleted: [] });
    await expect(readPulsBatch(payload([header(1)]))).rejects.toMatchObject({ status: 400 });
    await expect(readPulsBatch(payload([header(0, { schemaVersion: 2 })]))).rejects.toMatchObject({ status: 400, message: "unsupported protocol version" });
  });
});
