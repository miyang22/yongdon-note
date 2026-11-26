/* ==========================================================================
   용돈기입장 — Service Worker
   - 앱 껍데기(HTML·CSS·JS·아이콘·매니페스트)를 미리 캐시해 오프라인에서도 실행
   - 상대 경로(./)만 사용해 GitHub Pages 루트와 하위 경로(/저장소/) 모두에서 동작
   - 파일을 고쳐 배포할 때는 VERSION(또는 BUILD)을 올리면 새 캐시로 교체됩니다.
   ========================================================================== */
'use strict';

const VERSION = 'v1';
const BUILD = '4';
const CACHE_PREFIX = 'yongdon-note-';
const CACHE_NAME = CACHE_PREFIX + VERSION + '-' + BUILD;

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(PRECACHE_URLS.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) await cache.put(url, res);
      } catch (err) {
        /* 오프라인 설치 등: 개별 실패는 무시 */
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  event.respondWith(cacheFirst(req));
});

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_NAME);

  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;

  try {
    const res = await fetch(req);
    if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    if (req.mode === 'navigate') {
      const fallback = (await cache.match('./index.html')) || (await cache.match('./'));
      if (fallback) return fallback;
    }
    throw err;
  }
}
