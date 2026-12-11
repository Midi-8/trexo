// UI helpers: toast notifications, haptic/audio roulette alert, dev mode & PWA SW

let toastTimer = null;

export function isDevMode() {
    const host = window.location.hostname;
    const params = new URLSearchParams(window.location.search);
    return host === 'localhost' || host === '127.0.0.1' || params.get('dev') === '1';
}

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

/**
 * Triggers vibration + a short energetic dual-tone beep when selected by the roulette.
 * Fails silently on browsers/devices that block autoplay audio or lack Vibration API.
 */
export function triggerRouletteAlert() {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
            navigator.vibrate([180, 90, 180, 90, 320]);
        } catch {
            // Ignore restricted vibration contexts
        }
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const notes = [880, 1174.66]; // A5 -> D6 crisp athletic chime

        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now + idx * 0.14);

            gain.gain.setValueAtTime(0.001, now + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.18);

            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.14);
            osc.stop(now + idx * 0.14 + 0.2);
        });

        setTimeout(() => {
            ctx.close().catch(() => {});
        }, 600);
    } catch {
        // Autoplay policy may block before user gesture
    }
}

export function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') return;

    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
            console.warn('Service Worker não registado:', err);
        });
    });
}
