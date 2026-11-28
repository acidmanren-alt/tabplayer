// 端末内への保存(IndexedDB)
// IndexedDB はブラウザの中にある保存場所。ページを閉じても、オフラインでもデータが残る。
// 保存したデータはこの端末・このブラウザの中だけにあり、ネットには送られない。

const DB_NAME = "tabplayer";
const DB_VERSION = 1;
const STORE_SONGS = "songs";

let dbPromise = null;

// データベースを開く(初回は作る)
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SONGS)) {
          db.createObjectStore(STORE_SONGS, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

// IndexedDB の「リクエスト」を Promise(await で待てる形)に変換する小道具
function requestToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  const tx = db.transaction(STORE_SONGS, mode);
  // 「処理が全部終わった」合図を先に待ち受けておく
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  const result = await fn(tx.objectStore(STORE_SONGS));
  await done;
  return result;
}

// すべての曲を取得(曲名順)
async function getAllSongs() {
  const records = await withStore("readonly", (store) => requestToPromise(store.getAll()));
  return records.sort((a, b) => a.song.title.localeCompare(b.song.title, "ja"));
}

async function getSong(id) {
  return withStore("readonly", (store) => requestToPromise(store.get(id)));
}

// 曲を保存。同じ「曲名+作者」の曲がすでにあれば上書きする
// (iCloud Drive のファイルを直して読み込み直したときに、二重登録にならないように)
// 戻り値: "added"(新規)または "updated"(上書き)
async function saveSong(song) {
  const all = await getAllSongs();
  const same = all.find((r) => r.song.title === song.title && (r.song.artist || "") === (song.artist || ""));
  const record = {
    id: same ? same.id : (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
    song,
    importedAt: Date.now(),
    memo: same ? same.memo : undefined, // 練習メモ(将来用)は上書きしても残す
  };
  await withStore("readwrite", (store) => requestToPromise(store.put(record)));
  return same ? "updated" : "added";
}

async function deleteSong(id) {
  await withStore("readwrite", (store) => requestToPromise(store.delete(id)));
}
