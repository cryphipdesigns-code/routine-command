import { sampleEnd, sourceRevision, type HealthSample } from "../domain/health";
import { dayTimeline, hour } from "../domain/operating";

// Health records are outside the app snapshot, which is mirrored to local
// storage and sent to Supabase for signed-in users.
const databaseName = "routine-command-health";
const storeName = "samples";
const importKey = "last-import";

interface ImportStatus {
  id: typeof importKey;
  importedAt: string;
  source?: "file" | "shortcut";
}

async function transaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName, { keyPath: "id" }).createIndex("start", "start");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const active = database.transaction(storeName, mode);
      active.onabort = () => reject(active.error ?? new Error("Health storage transaction aborted."));
      try {
        const result = run(active.objectStore(storeName));
        active.oncomplete = () => resolve(result());
      } catch (error) {
        active.abort();
        reject(error);
      }
    });
  } finally {
    database.close();
  }
}

export function loadHealthDay(date: string | null, through = date) {
  return transaction("readonly", store => {
    const status = store.get(importKey) as IDBRequest<ImportStatus | undefined>;
    const bounds = date ? dayTimeline(date) : null;
    const samples = bounds && through ? store.index("start").getAll(IDBKeyRange.bound(bounds.start - 48 * hour, dayTimeline(through).end, false, true)) as IDBRequest<HealthSample[]> : null;
    return () => ({
      lastImport: status.result?.importedAt ?? null,
      lastSource: status.result?.source ?? "file",
      samples: samples?.result ?? [],
    });
  });
}

export function saveHealthSamples(samples: HealthSample[], importedAt: string, source: "file" | "shortcut" = "file") {
  return transaction("readwrite", store => {
    let added = 0;
    let revised = 0;
    const corrections = new Map<string, HealthSample>();
    for (const sample of samples) {
      if (sample.attributes.uuid && Number.isFinite(sourceRevision(sample))) {
        const known = corrections.get(sample.id);
        if (!known || sourceRevision(sample) > sourceRevision(known)) corrections.set(sample.id, sample);
      }
      const request = store.add(sample);
      request.onsuccess = () => added++;
      request.onerror = event => {
        if (request.error?.name === "ConstraintError") event.preventDefault();
      };
    }
    for (const sample of corrections.values()) {
      const request = store.get(sample.id) as IDBRequest<HealthSample | undefined>;
      request.onsuccess = () => {
        const existing = request.result;
        if (existing && sourceRevision(sample) > sourceRevision(existing) &&
          (!sample.attributes.shortcutCalorieDate || existing.value !== sample.value)) {
          store.put(sample);
          revised++;
        }
      };
    }
    store.put({ id: importKey, importedAt, source } satisfies ImportStatus);
    return () => ({ added, revised });
  });
}

export function exportHealthSamples(from?: string, through?: string) {
  return transaction("readonly", store => {
    const request = store.index("start").getAll() as IDBRequest<HealthSample[]>;
    return () => request.result.filter(sample =>
      (!from || sampleEnd(sample) >= dayTimeline(from).start) &&
      (!through || sample.start < dayTimeline(through).end));
  });
}

export function clearHealthSamples() {
  return transaction("readwrite", store => {
    store.clear();
    return () => undefined;
  });
}
