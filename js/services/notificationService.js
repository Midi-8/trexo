// Capacitor-ready Notifications, Haptics & Audio Alert Service
// Lazy-loads @capacitor/haptics & @capacitor/local-notifications ONLY on native Android/iOS.

import { getNativePlatform, isNativeApp } from './nativeService.js';

const ANDROID_ALERT_CHANNEL_ID = 'trexo-bereal-alerts';
let channelInitialized = false;
let hapticsModPromise = null;
let localNotifModPromise = null;

function loadHaptics() {
    if (!hapticsModPromise) {
        hapticsModPromise = import('@capacitor/haptics').catch(() => null);
    }
    return hapticsModPromise;
}

function loadLocalNotifications() {
    if (!localNotifModPromise) {
        localNotifModPromise = import('@capacitor/local-notifications').catch(() => null);
    }
    return localNotifModPromise;
}

async function ensureAndroidChannel() {
    if (channelInitialized || getNativePlatform() !== 'android') return;
    channelInitialized = true;
    try {
        const mod = await loadLocalNotifications();
        await mod?.LocalNotifications?.createChannel({
            id: ANDROID_ALERT_CHANNEL_ID,
            name: 'Alertas Trexo',
            description: 'Desafios espontâneos e alertas durante a corrida',
            importance: 5,
            visibility: 1,
            vibration: true
        });
    } catch {
        // Ignore channel setup failures
    }
}

export const notificationService = {
    vibrate(pattern = [180, 90, 180, 90, 320]) {
        if (isNativeApp()) {
            loadHaptics()
                .then((mod) => {
                    if (!mod?.Haptics) return;
                    return mod.Haptics.notification({ type: mod.NotificationType.Warning }).catch(
                        () => mod.Haptics.vibrate({ duration: 300 })
                    );
                })
                .catch(() => {});
            return;
        }
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
                navigator.vibrate(pattern);
            } catch {
                // Ignore restricted contexts
            }
        }
    },

    impact(style = 'medium') {
        if (isNativeApp()) {
            loadHaptics()
                .then((mod) => {
                    if (!mod?.Haptics) return;
                    const mapped =
                        style === 'heavy'
                            ? mod.ImpactStyle.Heavy
                            : style === 'light'
                              ? mod.ImpactStyle.Light
                              : mod.ImpactStyle.Medium;
                    return mod.Haptics.impact({ style: mapped });
                })
                .catch(() => {});
            return;
        }
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
                navigator.vibrate(style === 'heavy' ? 40 : 18);
            } catch {
                // Ignore
            }
        }
    },

    playAlertChime(notes = [880, 1174.66]) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;

        try {
            const ctx = new AudioCtx();
            const now = ctx.currentTime;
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
            }, 650);
        } catch {
            // Ignore autoplay restriction before user gesture
        }
    },

    async requestPermission() {
        if (isNativeApp()) {
            try {
                await ensureAndroidChannel();
                const mod = await loadLocalNotifications();
                if (!mod?.LocalNotifications) return;
                const current = await mod.LocalNotifications.checkPermissions();
                if (current.display !== 'granted') {
                    await mod.LocalNotifications.requestPermissions();
                }
            } catch {
                // Ignore
            }
            return;
        }
        if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
            try {
                await Notification.requestPermission();
            } catch {
                // Ignore
            }
        }
    },

    notifyBeRealAlert({ title = 'Hora do Trexo!', body = 'Tens 01:00 para cumprir o desafio.' } = {}) {
        this.vibrate([200, 90, 200, 90, 340]);
        this.playAlertChime([880, 1174.66, 1318.5]);

        if (isNativeApp()) {
            ensureAndroidChannel()
                .then(() => loadLocalNotifications())
                .then((mod) =>
                    mod?.LocalNotifications?.schedule({
                        notifications: [
                            {
                                id: Math.floor((Date.now() % 2000000000) + 1),
                                title,
                                body,
                                channelId: ANDROID_ALERT_CHANNEL_ID,
                                schedule: { at: new Date(Date.now() + 150) }
                            }
                        ]
                    })
                )
                .catch(() => {});
            return;
        }

        if (
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            document.visibilityState === 'hidden'
        ) {
            try {
                new Notification(title, { body, tag: 'trexo-bereal' });
            } catch {
                // Ignore Notification constructor restrictions on mobile browsers
            }
        }
    }
};
