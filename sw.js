/* 単語帳 Service Worker
   設計方針（安全第一・古い版に張り付かない・勉強中に勝手に再読み込みしない）:
   - HTML（ナビゲーション）: network-first。オンラインなら常に最新版、
     オフライン時だけキャッシュ。更新は「次に開く/再読み込みしたとき」に反映され、
     controllerchangeでの自動リロードはしない（ゲーム・勉強の途中を邪魔しない）。
   - 単語データJSON（tango-data / gist）: network-first＋キャッシュフォールバック。
     データ用キャッシュはバージョン更新でも消さない（オフライン用データを失わない）。
   - 同一オリジンの静的ファイル（アイコン・manifest）: stale-while-revalidate。
   - Supabase等のAPI・POST・その他クロスオリジン（フォント含む）: 素通し。
     引き継ぎコード・活動記録・広告カウント等の通信には一切触らない。
   - skipWaiting + clients.claim: 新SWをすぐ有効化するが、開いているページ自体は
     再読み込みされないので表示中の画面・ゲーム状態はそのまま。
   シェル（HTML等）のキャッシュを捨てたいときは CACHE_VERSION を上げる。
   ロールバック手順は報告参照（自己解除SWへの差し替え）。 */
const CACHE_VERSION = 'v1';
const SHELL_CACHE = 'tango-shell-' + CACHE_VERSION;
const DATA_CACHE = 'tango-data-v1'; /* バージョン更新でも保持 */
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* ネットワーク優先。成功したら指定キャッシュを更新し、失敗したらキャッシュを返す */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw e;
  }
}

/* キャッシュ優先で即返し、裏で更新（アイコン等の静的ファイル用） */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  const network = fetch(request).then((res) => {
    if (res && res.ok) cache.put(request, res.clone()).catch(() => {});
    return res;
  }).catch(() => hit);
  return hit || network;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; /* POST等は素通し */

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  /* Supabase等のAPIは絶対にキャッシュしない */
  if (url.hostname.endsWith('.supabase.co')) return;

  const sameOrigin = url.origin === self.location.origin;

  /* HTML: network-first（更新をすぐ反映、古い版に張り付かない） */
  if (req.mode === 'navigate' || (sameOrigin && /\.html?$/.test(url.pathname))) {
    event.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }

  /* 単語データJSON: network-first＋フォールバック（保持用キャッシュへ） */
  const isDataJson =
    (url.hostname === 'raw.githubusercontent.com' ||
     url.hostname === 'gist.githubusercontent.com') &&
    /\.json/.test(url.pathname);
  if (isDataJson) {
    event.respondWith(networkFirst(req, DATA_CACHE));
    return;
  }

  /* 同一オリジンの静的ファイル（アイコン・manifest等） */
  if (sameOrigin) {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }

  /* その他（フォント等クロスオリジン）は素通し */
});
