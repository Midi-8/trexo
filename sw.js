const CACHE_NAME = 'treximo-shell-v10';
const APP_SHELL = [
    './',
    './index.html',
    './manifest.json',
    './assets/icon.svg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './css/global.css',
    './css/onboarding.css',
    './css/grupo.css',
    './css/camera.css',
    './css/reveal.css',
    './css/feed.css',
    './css/admin.css',
    './css/run.css',
    './css/leaderboard.css',
    './css/profile.css',
    './js/supabase.js',
    './js/ui.js',
    './js/groups.js',
    './js/home.js',
    './js/feed.js',
    './js/camera.js',
    './js/reveal.js',
    './js/run.js',
    './js/leaderboard.js',
    './js/profile.js',
    './js/app.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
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

    // Never intercept Supabase API / Auth / Realtime / Storage or cross-origin requests
    if (url.hostname.endsWith('supabase.co') || url.origin !== self.location.origin) {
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
                        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
        );
        return;
    }

    // Stale-while-revalidate for static CSS/JS/SVG assets (0ms instant load + silent update)
    event.respondWith(
        caches.match(request).then((cached) => {
            const networkFetch = fetch(request)
                .then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
                    }
                    return response;
                })
                .catch(() => cached);

            return cached || networkFetch;
        })
    );
});
