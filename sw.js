// Service Worker
// - アプリ本体は事前にキャッシュし、オフラインでも開けるようにする
// - 文字認識のファイル（vendor/tesseract/）は初めて使ったときにキャッシュし、2 回目以降はオフラインで動かす
// - 自分のオリジン以外への通信は扱わない。利用者の画像やデータはキャッシュしない
//
// アプリを更新したら VERSION を上げること（上げないと利用者の端末で古いファイルが使われ続ける）。
const VERSION = '1.0.0';
const APP_CACHE = `iryohi-app-${VERSION}`;
const OCR_CACHE = 'iryohi-ocr-7.0.0'; // Tesseract.js のバージョンに合わせる

const APP_SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'js/app.js',
  'js/db.js',
  'js/store.js',
  'js/ocr.js',
  'js/sample-data.js',
  'js/core/money.js',
  'js/core/dates.js',
  'js/core/normalize.js',
  'js/core/aggregate.js',
  'js/core/deduction.js',
  'js/core/csv.js',
  'js/core/backup.js',
  'js/core/duplicates.js',
  'js/core/receipt-parser.js',
  'js/ui/dom.js',
  'js/ui/clipboard.js',
  'js/ui/entry-editor.js',
  'js/ui/register.js',
  'js/ui/list.js',
  'js/ui/export.js',
  'js/ui/settings.js',
  'vendor/tesseract/manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(APP_CACHE);
    await cache.addAll(APP_SHELL.map((p) => new Request(p, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([APP_CACHE, OCR_CACHE]);
    for (const key of await caches.keys()) {
      if (key.startsWith('iryohi-') && !keep.has(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

const scopeUrl = new URL(self.registration.scope);
const isOcrFile = (url) => url.pathname.startsWith(`${scopeUrl.pathname}vendor/tesseract/`) && !url.pathname.endsWith('/manifest.json');

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 外部への通信は扱わない（CSP でも禁止している）

  if (isOcrFile(url)) {
    event.respondWith(cacheFirst(OCR_CACHE, request));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cached = await caches.match('index.html', { cacheName: APP_CACHE });
      return cached ?? fetch(request);
    })());
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request, { cacheName: APP_CACHE, ignoreSearch: true });
    return cached ?? fetch(request);
  })());
});

async function cacheFirst(cacheName, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.status === 200) await cache.put(request, res.clone());
  return res;
}
