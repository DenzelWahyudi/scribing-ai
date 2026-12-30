import type { TrackRecord, TrackSummary } from '../types';
import { countTotalWords } from './lyrics';

const DB_NAME = 'scribing-ai-library';
const DB_VERSION = 1;
const STORE_NAME = 'tracks';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open local library.'));
  });
}

function toSummary(record: TrackRecord): TrackSummary {
  return {
    id: record.id,
    title: record.title,
    fileName: record.fileName,
    metadata: record.metadata,
    lineCount: record.lines.length,
    wordCount: countTotalWords(record.lines),
    modelId: record.modelId,
    quantization: record.quantization,
    backend: record.backend,
    language: record.language,
    transcriptMode: record.transcriptMode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    transcriptionMs: record.transcriptionMs,
  };
}

export async function saveTrackToLibrary(
  record: TrackRecord,
): Promise<{ saved: boolean; error?: string }> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save track.'));
      tx.onabort = () => reject(tx.error ?? new Error('Storage quota exceeded while saving track.'));
    });
    return { saved: true };
  } catch (err) {
    const message =
      err instanceof DOMException && err.name === 'QuotaExceededError'
        ? 'Browser storage quota is full. Your track plays normally, but was not saved to the local library.'
        : err instanceof Error
          ? err.message
          : 'Could not save track to local library.';
    return { saved: false, error: message };
  } finally {
    db?.close();
  }
}

export async function getTrackFromLibrary(id: string): Promise<TrackRecord | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<TrackRecord | null>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as TrackRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to load track.'));
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function getTracksFromLibrary(ids: string[]): Promise<TrackRecord[]> {
  if (ids.length === 0) return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<TrackRecord[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const found: TrackRecord[] = [];
      let pending = ids.length;
      let settled = false;

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err instanceof Error ? err : new Error('Failed to load tracks.'));
      };

      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            found.push(req.result as TrackRecord);
          }
          pending -= 1;
          if (pending === 0 && !settled) {
            settled = true;
            resolve(found);
          }
        };
        req.onerror = () => fail(req.error);
      }

      tx.onerror = () => fail(tx.error);
    });
  } finally {
    db?.close();
  }
}

export async function getAllTracksFromLibrary(): Promise<TrackRecord[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<TrackRecord[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('updatedAt');
      const results: TrackRecord[] = [];
      const req = index.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(results);
          return;
        }
        results.push(cursor.value as TrackRecord);
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read local library.'));
    });
  } finally {
    db?.close();
  }
}

export async function listLibrarySummaries(): Promise<TrackSummary[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    return await new Promise<TrackSummary[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('updatedAt');
      const results: TrackSummary[] = [];
      const req = index.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(results);
          return;
        }
        results.push(toSummary(cursor.value as TrackRecord));
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('Failed to read local library.'));
    });
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function deleteTrackFromLibrary(id: string): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete track.'));
    });
  } finally {
    db?.close();
  }
}

export async function clearLibrary(): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear library.'));
    });
  } finally {
    db?.close();
  }
}

export async function getStorageEstimate(): Promise<{ usage?: number; quota?: number }> {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      return { usage: est.usage, quota: est.quota };
    }
  } catch {
    // Ignore storage estimate failure.
  }
  return {};
}
