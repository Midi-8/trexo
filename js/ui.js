// UI helpers: toast notifications, offline sync badge, haptic/audio alerts & PWA SW

import { notificationService } from './services/notificationService.js';
import { isNativeApp } from './services/nativeService.js';

let toastTimer = null;

export function showToast(message, durationMs = 3000, variant = 'volt') {
    const globalToast = document.getElementById('globalToast');
    if (!globalToast) return;

    clearTimeout(toastTimer);
    globalToast.textContent = message;
    globalToast.classList.remove('hidden', 'toast-light', 'toast-error');

    if (variant === 'light') globalToast.classList.add('toast-light');
    if (variant === 'error') globalToast.classList.add('toast-error');

    toastTimer = setTimeout(() => {
        globalToast.classList.add('hidden');
    }, durationMs);
}

export function updateOfflineSyncBadge(pendingCount, { syncing = false } = {}) {
    const badge = document.getElementById('offlineSyncPill');
    if (!badge) return;
    if (!pendingCount || pendingCount <= 0) {
        badge.classList.add('hidden');
        badge.classList.remove('is-syncing');
        return;
    }
    badge.textContent = syncing
        ? `A sincronizar (${pendingCount})...`
        : pendingCount === 1
          ? 'Guardado para sincronizar'
          : `${pendingCount} fotos guardadas para sincronizar`;
    badge.classList.remove('hidden');
    badge.classList.toggle('is-syncing', syncing);
}

export function triggerRouletteAlert() {
    notificationService.vibrate([180, 90, 180, 90, 320]);
    notificationService.playAlertChime([880, 1174.66]);
}

export function registerServiceWorker() {
    if (isNativeApp()) return;
    if (!('serviceWorker' in navigator)) return;

    const isLocalhost =
        window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

    if (import.meta.env.DEV || isLocalhost || window.location.protocol !== 'https:') {
        return;
    }

    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
            console.warn('Service Worker não registado:', err);
        });
    });
}
