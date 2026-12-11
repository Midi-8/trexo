// Capacitor-ready Notifications, Haptics & Audio Alert Service
// Swap internals to @capacitor/local-notifications & @capacitor/haptics in native builds.

export const notificationService = {
    vibrate(pattern = [180, 90, 180, 90, 320]) {
        const nativeHaptics = window?.Capacitor?.Plugins?.Haptics;
        if (nativeHaptics?.vibrate) {
            nativeHaptics.vibrate({ duration: 300 }).catch?.(() => {});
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
        const nativeLocal = window?.Capacitor?.Plugins?.LocalNotifications;
        if (nativeLocal?.requestPermissions) {
            try {
                await nativeLocal.requestPermissions();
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

        const nativeLocal = window?.Capacitor?.Plugins?.LocalNotifications;
        if (nativeLocal?.schedule) {
            nativeLocal
                .schedule({
                    notifications: [
                        {
                            id: Math.floor(Date.now() % 1000000),
                            title,
                            body,
                            schedule: { at: new Date(Date.now() + 100) }
                        }
                    ]
                })
                .catch?.(() => {});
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
