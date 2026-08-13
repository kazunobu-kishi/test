// 保存まわり。
//
// 音声データは大きいので IndexedDB、設定は小さいので localStorage に置く。
// どちらもプライベートウィンドウ等で使えないことがあるため、
// 失敗してもアプリが止まらないよう常にメモリ上の代替へ退避する。

const DB_NAME = 'radio-studio';
const DB_VERSION = 1;
const STORE = 'pad-audio';

let dbPromise = null;
const memoryAudio = new Map();
let indexedDbBroken = false;

function openDb() {
  if (indexedDbBroken || typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB unavailable'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((err) => {
      indexedDbBroken = true;
      throw err;
    });
  }
  return dbPromise;
}

function tx(db, mode) {
  return db.transaction(STORE, mode).objectStore(STORE);
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putAudio(id, blob) {
  memoryAudio.set(id, blob);
  try {
    const db = await openDb();
    await request(tx(db, 'readwrite').put({ id, blob }));
  } catch {
    /* メモリ上には残るので、このセッション中は使える */
  }
}

export async function getAudio(id) {
  if (memoryAudio.has(id)) return memoryAudio.get(id);
  try {
    const db = await openDb();
    const row = await request(tx(db, 'readonly').get(id));
    return row?.blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteAudio(id) {
  memoryAudio.delete(id);
  try {
    const db = await openDb();
    await request(tx(db, 'readwrite').delete(id));
  } catch {
    /* 消せなくても実害はない */
  }
}

/** 保存された音源の合計サイズ（バイト）。管理画面の表示用。 */
export async function audioUsage() {
  try {
    const db = await openDb();
    const rows = await request(tx(db, 'readonly').getAll());
    return rows.reduce((sum, row) => sum + (row.blob?.size ?? 0), 0);
  } catch {
    let sum = 0;
    for (const blob of memoryAudio.values()) sum += blob.size;
    return sum;
  }
}

const memoryLocal = new Map();

export function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw != null) return JSON.parse(raw);
  } catch {
    if (memoryLocal.has(key)) return memoryLocal.get(key);
  }
  return fallback;
}

export function writeJson(key, value) {
  memoryLocal.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 容量超過やプライベートモード。メモリ上には残る */
  }
}

export const KEYS = {
  pads: 'radio-studio.pads',
  presets: 'radio-studio.presets',
  lastState: 'radio-studio.last-state',
};
