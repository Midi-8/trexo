// Capacitor-ready Notifications, Haptics & Audio Alert Service
// Uses @capacitor/haptics & @capacitor/local-notifications natively on Android/iOS,
// with automatic fallback to Web Vibration, Web Audio & Notification API on browsers.

import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';

const ANDROID_ALERT_CHANNEL_ID = 'treximo-bereal-alerts';
let channelInitialized = false;

async function ensureAndroidChannel() {
    if (channelInitialized || Capacitor.getPlatform() !== 'android') return;
    channelInitialized = true;
    try {
        await LocalNotifications.createChannel({
            id: ANDROID_ALERT_CHANNEL_ID,
            name: 'Alertas Tréximo',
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
        if (Capacitor.isNativePlatform()) {
            Haptics.notification({ type: NotificationType.Warning })
                .catch(() => Haptics.vibrate({ duration: 300 }))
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
        if (Capacitor.isNativePlatform()) {
            const mapped =
                style === 'heavy'
                    ? ImpactStyle.Heavy
                    : style === 'light'
                      ? ImpactStyle.Light
                      : ImpactStyle.Medium;
            Haptics.impact({ style: mapped }).catch(() => {});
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
        if (Capacitor.isNativePlatform()) {
            try {
                await ensureAndroidChannel();
                const current = await LocalNotifications.checkPermissions();
                if (current.display !== 'granted') {
                    await LocalNotifications.requestPermissions();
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

    notifyBeRealAlert({ title = 'Hora do Tréximo!', body = 'Tens 01:00 para cumprir o desafio.' } = {}) {
        this.vibrate([200, 90, 200, 90, 340]);
        this.playAlertChime([880, 1174.66, 1318.5]);

        if (Capacitor.isNativePlatform()) {
            ensureAndroidChannel()
                .then(() =>
                    LocalNotifications.schedule({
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
                new Notification(title, { body, tag: 'treximo-bereal' });
            } catch {
                // Ignore Notification constructor restrictions on mobile browsers
            }
        }
    }
};
