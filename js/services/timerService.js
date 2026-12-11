// Pure, DOM-free BeReal Challenge Engine, Countdown Timer & Spontaneous Alert Scheduler

export const BEREAL_CHALLENGES = [
    {
        id: 'feet-off-ground',
        shortLabel: 'Sem os pés no chão',
        prompt: 'Tira uma foto sem os pés no chão.'
    },
    {
        id: 'pace-leader',
        shortLabel: 'Quem puxa pelo grupo',
        prompt: 'Mostra quem vai a puxar pelo grupo.'
    },
    {
        id: 'three-more-km',
        shortLabel: 'Aguenta mais 3 km',
        prompt: 'Cara de quem ainda aguenta mais 3 km.'
    },
    {
        id: 'moving-selfie',
        shortLabel: 'Selfie em movimento',
        prompt: 'Selfie em movimento com o grupo atrás.'
    },
    {
        id: 'shoes-in-action',
        shortLabel: 'Ténis no asfalto',
        prompt: 'Foto dos ténis em ação no percurso.'
    },
    {
        id: 'best-view',
        shortLabel: 'Vista do percurso',
        prompt: 'Mostra a vista mais épica deste quilómetro.'
    },
    {
        id: 'watch-check',
        shortLabel: 'Ritmo no pulso',
        prompt: 'Mostra o relógio ou o ritmo de quem vai ao teu lado.'
    },
    {
        id: 'sprint-face',
        shortLabel: 'Sprint espontâneo',
        prompt: 'Apanha o grupo em modo sprint agora mesmo.'
    }
];

let lastChallengeIdx = -1;

export function pickChallengePrompt({ customPrompt = '', excludeIndex = lastChallengeIdx } = {}) {
    const cleanCustom = String(customPrompt || '').trim();
    if (cleanCustom) {
        const shortLabel =
            cleanCustom.length > 36 ? `${cleanCustom.slice(0, 34).trim()}…` : cleanCustom;
        return {
            id: 'custom',
            shortLabel,
            prompt: cleanCustom
        };
    }

    let idx = Math.floor(Math.random() * BEREAL_CHALLENGES.length);
    if (idx === excludeIndex && BEREAL_CHALLENGES.length > 1) {
        idx = (idx + 1) % BEREAL_CHALLENGES.length;
    }
    lastChallengeIdx = idx;
    return { ...BEREAL_CHALLENGES[idx] };
}

export function formatCountdownSeconds(totalSec) {
    const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const timerService = {
    /**
     * 01:00 BeReal capture countdown that seamlessly transitions into late-seconds tracking
     * when expired so photos can still be captured with authentic "Fora de tempo" metadata.
     */
    createCaptureCountdown({ durationSec = 60, onTick, onExpire } = {}) {
        let intervalId = null;
        let remainingSec = durationSec;
        let lateBySec = 0;
        let expired = false;

        function stop() {
            if (intervalId) {
                clearInterval(intervalId);
                intervalId = null;
            }
        }

        function start(customDurationSec = durationSec) {
            stop();
            remainingSec = customDurationSec;
            lateBySec = 0;
            expired = false;
            onTick?.({
                remainingSec,
                lateBySec,
                isLate: false,
                formatted: formatCountdownSeconds(remainingSec)
            });

            intervalId = setInterval(() => {
                if (!expired) {
                    remainingSec -= 1;
                    if (remainingSec > 0) {
                        onTick?.({
                            remainingSec,
                            lateBySec: 0,
                            isLate: false,
                            formatted: formatCountdownSeconds(remainingSec)
                        });
                    } else {
                        remainingSec = 0;
                        expired = true;
                        onTick?.({
                            remainingSec: 0,
                            lateBySec: 0,
                            isLate: true,
                            formatted: '00:00'
                        });
                        onExpire?.();
                    }
                } else {
                    lateBySec += 1;
                    onTick?.({
                        remainingSec: 0,
                        lateBySec,
                        isLate: true,
                        formatted: `+${formatCountdownSeconds(lateBySec)}`
                    });
                }
            }, 1000);
        }

        return {
            start,
            stop,
            getState: () => ({
                remainingSec,
                lateBySec,
                isLate: expired
            })
        };
    },

    /**
     * Schedules a single spontaneous BeReal alert during an active run between
     * 30% and 75% of the expected workout duration (default 30 min -> 9–22.5 min).
     * Advances only while the run is actively ticking (pauses when run pauses).
     */
    createBeRealScheduler({
        expectedDurationSec = 1800,
        minRatio = 0.3,
        maxRatio = 0.75,
        onTrigger
    } = {}) {
        let triggerAtActiveSec = null;
        let triggered = false;
        let activeRunSec = 0;

        function computeRandomTarget() {
            const minSec = Math.max(60, Math.round(expectedDurationSec * minRatio));
            const maxSec = Math.max(minSec + 30, Math.round(expectedDurationSec * maxRatio));
            return minSec + Math.floor(Math.random() * (maxSec - minSec + 1));
        }

        function arm() {
            if (triggerAtActiveSec === null && !triggered) {
                triggerAtActiveSec = computeRandomTarget();
            }
            return triggerAtActiveSec;
        }

        function tickActiveSecond(customPrompt = '') {
            if (triggered) return false;
            if (triggerAtActiveSec === null) arm();
            activeRunSec += 1;
            if (activeRunSec >= triggerAtActiveSec) {
                return triggerNow(customPrompt);
            }
            return false;
        }

        function triggerNow(customPrompt = '') {
            triggered = true;
            const challenge = pickChallengePrompt({ customPrompt });
            onTrigger?.({
                challenge,
                triggeredAt: new Date().toISOString(),
                activeRunSec
            });
            return true;
        }

        function reset() {
            triggerAtActiveSec = null;
            triggered = false;
            activeRunSec = 0;
        }

        return {
            arm,
            tickActiveSecond,
            triggerNow,
            reset,
            getScheduledSecond: () => triggerAtActiveSec,
            hasTriggered: () => triggered
        };
    }
};
