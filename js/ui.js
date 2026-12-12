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

/**
 * Syncs CSS --app-height & --keyboard-offset with window.visualViewport
 * so fixed views, bottom sheets, and chat composers stay cleanly above iOS/Android soft keyboards.
 */
export function initVisualViewportSync() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const root = document.documentElement;

    const syncViewport = () => {
        const vv = window.visualViewport;
        if (!vv) {
            root.style.setProperty('--app-height', `${window.innerHeight}px`);
            root.style.setProperty('--keyboard-offset', '0px');
            return;
        }
        const height = Math.round(vv.height);
        const keyboardOffset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        root.style.setProperty('--app-height', `${height}px`);
        root.style.setProperty('--keyboard-offset', `${keyboardOffset}px`);
        root.classList.toggle('is-keyboard-open', keyboardOffset > 110);
    };

    syncViewport();

    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', syncViewport);
        window.visualViewport.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', () => setTimeout(syncViewport, 120));

    // Keep focused inputs gently visible inside scrollable panels when soft keyboard slides up
    document.addEventListener('focusin', (e) => {
        const el = e.target;
        if (!el || !el.matches('input, textarea, select')) return;
        setTimeout(() => {
            if (document.activeElement === el && typeof el.scrollIntoView === 'function') {
                el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            }
        }, 220);
    });
}
