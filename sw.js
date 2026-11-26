/* ==========================================================================
   용돈기입장 — Service Worker
   - 앱 껍데기(HTML·CSS·JS·아이콘·매니페스트)를 미리 캐시해 오프라인에서도 실행
   - 상대 경로(./)만 사용해 GitHub Pages 루트와 하위 경로(/저장소/) 모두에서 동작
   - HTML·CSS·JS·매니페스트는 네트워크 우선(새로 배포하면 바로 반영), 실패하면 캐시
   - 아이콘·이미지는 캐시 우선(?v=5 같은 버전 쿼리로 캐시를 새로 받음)
   - 파일을 고쳐 배포할 때는 VERSION(또는 BUILD)을 올리면 새 캐시로 교체됩니다.
   ========================================================================== */
'use strict';

const VERSION = 'v2';
const BUILD = '5';
const CACHE_PREFIX = 'yongdon-note-';
const CACHE_NAME = CACHE_PREFIX + VERSION + '-' + BUILD;

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css?v=5',
  './app.js?v=5',
  './manifest.json?v=5',
  './icon-192.png?v=5',
  './icon-512.png?v=5'
];

/* 항상 최신을 먼저 확인하는 요청(문서·스타일·스크립트·매니페스트) */
function isFreshFirst(req, url) {
  if (req.mode === 'navigate') return true;
  if (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html')) return true;
  if (req.destination === 'document' || req.destination === 'style' || req.destination === 'script') return true;
  if (url.pathname.endsWith('/app.js') || url.pathname.endsWith('/sw.js')) return true;
  if (url.pathname.endsWith('/manifest.json')) return true;
  return false;
}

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

  event.respondWith(isFreshFirst(req, url) ? networkFirst(req) : cacheFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const res = await fetch(req, { cache: 'no-store' });
    if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
      cache.put(req, res.clone()).catch(() => {});
      /* 같은 파일의 버전 없는 요청도 최신본으로 맞춰 둔다 */
      const plain = new URL(req.url);
      if (plain.search) {
        plain.search = '';
        cache.put(plain.href, res.clone()).catch(() => {});
      }
    }
    return res;
  } catch (err) {
    const cached = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
    if (cached) return cached;
    if (req.mode === 'navigate') {
      const fallback = (await cache.match('./index.html')) || (await cache.match('./'));
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_NAME);

  const cached = await cache.match(req, { ignoreSearch: false });
  if (cached) return cached;

  try {
    const res = await fetch(req);
    if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    const loose = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
    if (loose) return loose;
    throw err;
  }
}
