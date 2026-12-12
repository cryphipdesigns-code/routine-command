import { healthDayBounds, type HealthSample } from "../domain/health";

// Health records are outside the app snapshot, which is mirrored to local
// storage and sent to Supabase for signed-in users.
const databaseName = "routine-command-health";
const storeName = "samples";
const importKey = "last-import";

interface ImportStatus {
  id: typeof importKey;
  importedAt: string;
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

export function loadHealthDay(date: string | null) {
  return transaction("readonly", store => {
    const status = store.get(importKey) as IDBRequest<ImportStatus | undefined>;
    const samples = date ? store.index("start").getAll(IDBKeyRange.bound(...healthDayBounds(date), false, true)) as IDBRequest<HealthSample[]> : null;
    return () => ({ lastImport: status.result?.importedAt ?? null, samples: samples?.result ?? [] });
  });
}

export function saveHealthSamples(samples: HealthSample[], importedAt: string) {
  return transaction("readwrite", store => {
    let added = 0;
    for (const sample of samples) {
      const request = store.add(sample);
      request.onsuccess = () => added++;
      request.onerror = event => {
        if (request.error?.name === "ConstraintError") event.preventDefault();
      };
    }
    store.put({ id: importKey, importedAt } satisfies ImportStatus);
    return () => added;
  });
}

export function exportHealthSamples() {
  return transaction("readonly", store => {
    const request = store.index("start").getAll() as IDBRequest<HealthSample[]>;
    return () => request.result;
  });
}

export function clearHealthSamples() {
  return transaction("readwrite", store => {
    store.clear();
    return () => undefined;
  });
}
