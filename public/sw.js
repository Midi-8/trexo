const CACHE_NAME = 'trexo-shell-v15';
const APP_SHELL = [
    './',
    './index.html',
    './manifest.json',
    './assets/icon.svg',
    './assets/logo-mark.svg',
    './assets/favicon-32.png',
    './assets/favicon-64.png',
    './assets/apple-touch-icon.png',
    './assets/icon-192.png',
    './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches
            .open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_SHELL))
            .catch(() => {})
    );
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        )
    );
    self.clients.claim();
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    // Never intercept Supabase API / Auth / Realtime / Storage, cross-origin, or Vite dev URLs
    if (
        url.hostname.endsWith('supabase.co') ||
        url.origin !== self.location.origin ||
        url.pathname.startsWith('/@') ||
        url.pathname.startsWith('/node_modules/')
    ) {
        return;
    }

    const isNavigation =
        request.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');

    // Network-first for HTML documents so updates land immediately
    if (isNavigation) {
        event.respondWith(
            fetch(request)
                .then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches
                            .open(CACHE_NAME)
                            .then((cache) => cache.put(request, copy))
                            .catch(() => {});
                    }
                    return response;
                })
                .catch(() =>
                    caches.match(request).then((cached) => cached || caches.match('./index.html'))
                )
        );
        return;
    }

    // Cache-first for Vite content-hashed immutable bundles (/assets/name-HASH.js|css)
    const isImmutableHashedAsset = /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.(js|css)$/.test(url.pathname);
    if (isImmutableHashedAsset) {
        event.respondWith(
            caches.match(request).then((cached) => {
                if (cached) return cached;
                return fetch(request).then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches
                            .open(CACHE_NAME)
                            .then((cache) => cache.put(request, copy))
                            .catch(() => {});
                    }
                    return response;
                });
            })
        );
        return;
    }

    // Stale-while-revalidate for other static same-origin assets
    event.respondWith(
        caches.match(request).then((cached) => {
            const networkFetch = fetch(request)
                .then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches
                            .open(CACHE_NAME)
                            .then((cache) => cache.put(request, copy))
                            .catch(() => {});
                    }
                    return response;
                })
                .catch(() => cached);

            return cached || networkFetch;
        })
    );
});
