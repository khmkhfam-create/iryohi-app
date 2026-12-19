// IndexedDB の薄いラッパ。保存するのは文字データだけ（画像は保存しない）。
// 本番データとサンプルデータは別のデータベースに分ける。

export const DB_NAMES = Object.freeze({ real: 'iryohi', sample: 'iryohi-sample' });
const DB_VERSION = 1;
const LIST_STORES = ['people', 'providers', 'entries'];
const META_STORE = 'meta';

function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('保存が中断されました'));
  });
}

/** @returns {Promise<IDBDatabase>} */
export function openDb(name) {
  if (!('indexedDB' in globalThis)) {
    return Promise.reject(new Error('このブラウザではデータを保存できません（IndexedDB が使えません）'));
  }
  const req = indexedDB.open(name, DB_VERSION);
  req.onupgradeneeded = () => {
    const db = req.result;
    for (const s of LIST_STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: 'key' });
  };
  return new Promise((resolve, reject) => {
    req.onsuccess = () => {
      const db = req.result;
      // 別のタブで削除・更新されたら閉じる
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('ほかのタブでこのアプリが開いています。閉じてから再度お試しください'));
  });
}

/** すべてのデータを読み込む */
export async function readAll(db) {
  const tx = db.transaction([...LIST_STORES, META_STORE], 'readonly');
  const [people, providers, entries, settingsRow] = await Promise.all([
    promisify(tx.objectStore('people').getAll()),
    promisify(tx.objectStore('providers').getAll()),
    promisify(tx.objectStore('entries').getAll()),
    promisify(tx.objectStore(META_STORE).get('settings')),
  ]);
  return { people, providers, entries, settings: settingsRow?.value ?? null };
}

/**
 * 変更をまとめて 1 つのトランザクションで書き込む。
 * 配列は「変更があった要素の参照が変わる」前提で差分を取る。
 */
export async function writeDiff(db, prev, next) {
  const tx = db.transaction([...LIST_STORES, META_STORE], 'readwrite');
  for (const s of LIST_STORES) {
    const store = tx.objectStore(s);
    const before = new Map((prev[s] ?? []).map((x) => [x.id, x]));
    const afterIds = new Set();
    for (const item of next[s] ?? []) {
      afterIds.add(item.id);
      if (before.get(item.id) !== item) store.put(item);
    }
    for (const id of before.keys()) if (!afterIds.has(id)) store.delete(id);
  }
  if (prev.settings !== next.settings) tx.objectStore(META_STORE).put({ key: 'settings', value: next.settings });
  await txDone(tx);
}

/** すべてを書き直す（読み込み・全削除用） */
export async function replaceAll(db, data) {
  const tx = db.transaction([...LIST_STORES, META_STORE], 'readwrite');
  for (const s of LIST_STORES) {
    const store = tx.objectStore(s);
    store.clear();
    for (const item of data[s] ?? []) store.put(item);
  }
  tx.objectStore(META_STORE).put({ key: 'settings', value: data.settings });
  await txDone(tx);
}

/** データベースごと削除する */
export function deleteDb(name) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve(); // 開いている接続が閉じたあとに削除される
  });
}
