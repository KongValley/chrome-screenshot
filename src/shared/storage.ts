import { CaptureItem, CaptureSummary, DEFAULT_RECORD_CONFIG, RecordConfig } from './types';
import { dataUrlToBlob, makeThumbnail } from './imageUtils';

const DB_NAME = 'snapcast-db';
const DB_VERSION = 1;
const STORE_CAPTURES = 'captures';
const MAX_CAPTURES = 20;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CAPTURES)) {
        const store = db.createObjectStore(STORE_CAPTURES, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => {
      const database = req.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    req.onerror = () => reject(req.error);
  });
}

async function withCaptures<Result>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => Result
): Promise<Result> {
  const db = await openDB();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const transaction = db.transaction(STORE_CAPTURES, mode);
      const result = run(transaction.objectStore(STORE_CAPTURES));
      transaction.oncomplete = () => resolve(result());
      transaction.onabort = () => reject(transaction.error ?? new Error('截图存储操作中断'));
    });
  } finally {
    db.close();
  }
}

export async function saveCapture(item: CaptureItem): Promise<void> {
  const thumbnail = await makeThumbnail(item.blob);
  await withCaptures('readwrite', (store) => {
    store.put({ ...item, thumbnail });
    const keys = store.index('createdAt').openKeyCursor(null, 'prev');
    let skipped = false;
    keys.onsuccess = () => {
      const cursor = keys.result;
      if (!cursor) return;
      if (!skipped) {
        skipped = true;
        cursor.advance(MAX_CAPTURES);
        return;
      }
      store.delete(cursor.primaryKey);
      cursor.continue();
    };
    return () => undefined;
  });
}

type StoredCapture = (CaptureItem & { thumbnail: string }) |
  (Omit<CaptureItem, 'blob'> & { dataUrl: string });

export async function getCapture(id: string): Promise<CaptureItem | null> {
  const item = await withCaptures('readonly', (store) => {
    const request = store.get(id);
    return () => request.result as StoredCapture | undefined;
  });
  if (!item) return null;
  if ('blob' in item) return item;
  const { dataUrl, ...metadata } = item;
  return { ...metadata, blob: await dataUrlToBlob(dataUrl) };
}

export async function listCaptures(limit = MAX_CAPTURES): Promise<CaptureSummary[]> {
  const items = await withCaptures('readonly', (store) => {
    const summaries: CaptureSummary[] = [];
    const request = store.index('createdAt').openCursor(null, 'prev');
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const item = cursor.value as StoredCapture;
      const { id, title, url, width, height, mode, createdAt } = item;
      summaries.push({ id, title, url, width, height, mode, createdAt,
        thumbnail: 'thumbnail' in item ? item.thumbnail : '' });
      if (summaries.length < limit) cursor.continue();
    };
    return () => summaries;
  });
  for (const summary of items) {
    if (summary.thumbnail) continue;
    const legacy = await getCapture(summary.id);
    if (!legacy) continue;
    summary.thumbnail = await makeThumbnail(legacy.blob);
    await withCaptures('readwrite', (store) => {
      const exists = store.getKey(summary.id);
      exists.onsuccess = () => {
        if (exists.result) store.put({ ...legacy, thumbnail: summary.thumbnail });
      };
      return () => undefined;
    });
  }
  return items;
}

export async function deleteCapture(id: string): Promise<void> {
  await withCaptures('readwrite', (store) => {
    store.delete(id);
    return () => undefined;
  });
}

export async function clearCaptures(): Promise<void> {
  await withCaptures('readwrite', (store) => {
    store.clear();
    return () => undefined;
  });
}

export const RECORD_CONFIG_KEY = 'snapcast_record_config';

export async function loadRecordConfig(): Promise<RecordConfig> {
  try {
    const res = await chrome.storage.local.get(RECORD_CONFIG_KEY);
    return { ...DEFAULT_RECORD_CONFIG, ...(res[RECORD_CONFIG_KEY] as Partial<RecordConfig>) };
  } catch {
    return { ...DEFAULT_RECORD_CONFIG, micAudio: false, webcamPip: false };
  }
}

export async function saveRecordConfig(config: RecordConfig): Promise<void> {
  await chrome.storage.local.set({ [RECORD_CONFIG_KEY]: config });
}
