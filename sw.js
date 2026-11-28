// Service Worker(サービスワーカー)
// ブラウザの裏で動く小さな係。アプリのファイルを端末に取っておき、ネットにつながらないときはそれを使う。
// → 電波のない場所でも、ホーム画面のアイコンからアプリが開ける。
//
// 方針:「ネット優先、だめなら保存しておいたもの」
//   ネットにつながるときは常に最新のファイルを使う(直したのに古いまま…が起きにくい)。
//   取れたファイルは保存しておき、オフラインのときだけ保存分を使う。
// ※曲データはここでは扱わない(曲は IndexedDB に保存している)。

const CACHE = "tabplayer-v3";

// オフラインでも開けるように、最初に保存しておくファイル
const APP_FILES = [
  "./",
  "index.html",
  "css/style.css",
  "js/song.js",
  "js/storage.js",
  "js/tab-render.js",
  "js/audio.js",
  "js/app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
];

// インストール時:アプリのファイルをまとめて保存
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting(); // 新しい版をすぐ使えるようにする
});

// 有効化時:古い版の保存分を消す
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// ファイルの読み込みのたびに呼ばれる
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // 自分のサイトのファイルを読むとき(GET)だけ担当する。曲サンプル(samples/)は保存しない
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.includes("/samples/")) return;

  event.respondWith(
    // cache: "no-cache" = ブラウザ内の一時保存(GitHub は約10分保存させる)を使わず、毎回「新しい版がないか」をサーバーに確かめる。
    // 変わっていなければ中身は送られてこないので、通信量はほとんど増えない。
    fetch(req.url, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html")))
  );
});
