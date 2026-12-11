// Live Run Presence & Instant Cheer ("Força! ⚡") over Supabase Realtime (zero DB writes)

const CHEER_COOLDOWN_MS = 4000;
const PROGRESS_THROTTLE_MS = 8000;

/**
 * Plays a short, uplifting ascending triad chime (C5 -> E5 -> G5) via Web Audio API.
 */
export function playCheerChime() {
    try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const notes = [523.25, 659.25, 783.99];

        notes.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + idx * 0.09);

            gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
            gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.09 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.28);

            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.09);
            osc.stop(now + idx * 0.09 + 0.3);
        });

        setTimeout(() => {
            if (ctx.state !== 'closed') ctx.close().catch(() => {});
        }, 900);
    } catch {
        // Ignore audio restrictions if user gesture hasn't unlocked AudioContext
    }
}

export function createLiveRunController({
    supabase,
    getCurrentUser,
    getActiveGroupCode,
    getActiveUserName,
    onPresenceChange,
    onCheerReceived
}) {
    let channel = null;
    let connectedGroup = '';
    let isSubscribed = false;
    let isTracking = false;
    let activeRunners = [];
    let lastBroadcastAt = 0;
    let lastBroadcastKm = -1;
    let pendingPayload = null;
    const cheerCooldowns = new Map();

    function syncPresenceList() {
        if (!channel) {
            activeRunners = [];
            onPresenceChange?.([]);
            return;
        }
        const state = channel.presenceState() || {};
        const runners = [];

        Object.entries(state).forEach(([key, entries]) => {
            const latest = Array.isArray(entries) && entries.length > 0 ? entries[entries.length - 1] : null;
            if (!latest || !latest.running) return;
            runners.push({
                userId: latest.user_id || key,
                name: String(latest.name || 'Atleta'),
                distanceKm: Number(latest.distanceKm) || 0,
                paceLabel: String(latest.paceLabel || '--:--/KM'),
                startedAt: latest.startedAt || ''
            });
        });

        runners.sort((a, b) => b.distanceKm - a.distanceKm);
        activeRunners = runners;
        onPresenceChange?.(runners);
    }

    function disconnect() {
        if (channel && supabase) {
            if (isTracking) {
                try {
                    channel.untrack();
                } catch {
                    // Ignore untrack error during teardown
                }
            }
            supabase.removeChannel(channel);
        }
        channel = null;
        connectedGroup = '';
        isSubscribed = false;
        isTracking = false;
        pendingPayload = null;
        lastBroadcastAt = 0;
        lastBroadcastKm = -1;
        activeRunners = [];
        onPresenceChange?.([]);
    }

    function connect(groupCode) {
        const gCode = groupCode || getActiveGroupCode();
        if (!supabase || !gCode || gCode === 'NO_GROUP') {
            disconnect();
            return;
        }
        if (connectedGroup === gCode && channel) return;

        disconnect();
        connectedGroup = gCode;
        const user = getCurrentUser();
        const presenceKey = user?.id || `anon-${Date.now()}`;

        channel = supabase.channel(`live_runs:${gCode}`, {
            config: {
                presence: { key: presenceKey },
                broadcast: { self: false }
            }
        });

        channel
            .on('presence', { event: 'sync' }, syncPresenceList)
            .on('presence', { event: 'join' }, syncPresenceList)
            .on('presence', { event: 'leave' }, syncPresenceList)
            .on('broadcast', { event: 'cheer' }, ({ payload }) => {
                const me = getCurrentUser();
                if (!me?.id || !payload || payload.toUserId !== me.id) return;
                onCheerReceived?.({
                    fromName: String(payload.fromName || 'Colega')
                });
            })
            .subscribe(async (status) => {
                if (status === 'SUBSCRIBED') {
                    isSubscribed = true;
                    if (isTracking && pendingPayload && channel) {
                        try {
                            await channel.track(pendingPayload);
                        } catch {
                            // Ignore track retry error
                        }
                    }
                }
            });
    }

    function buildPresencePayload({ distanceKm = 0, paceLabel = '--:--/KM' } = {}) {
        const user = getCurrentUser();
        return {
            running: true,
            user_id: user?.id || '',
            name: getActiveUserName(),
            distanceKm: Number(Number(distanceKm || 0).toFixed(2)),
            paceLabel: String(paceLabel || '--:--/KM'),
            startedAt: pendingPayload?.startedAt || new Date().toISOString()
        };
    }

    async function startBroadcast({ distanceKm = 0, paceLabel = '--:--/KM' } = {}) {
        const gCode = getActiveGroupCode();
        if (!supabase || !gCode || gCode === 'NO_GROUP') return;
        if (connectedGroup !== gCode || !channel) {
            connect(gCode);
        }

        isTracking = true;
        pendingPayload = buildPresencePayload({ distanceKm, paceLabel });
        lastBroadcastAt = Date.now();
        lastBroadcastKm = Number(distanceKm) || 0;

        if (isSubscribed && channel) {
            try {
                await channel.track(pendingPayload);
            } catch {
                // Will sync on SUBSCRIBED callback
            }
        }
    }

    async function updateBroadcast({ distanceKm = 0, paceLabel = '--:--/KM' } = {}) {
        if (!isTracking || !channel) return;
        const now = Date.now();
        const km = Number(distanceKm) || 0;
        if (now - lastBroadcastAt < PROGRESS_THROTTLE_MS && km - lastBroadcastKm < 0.08) {
            return;
        }

        pendingPayload = buildPresencePayload({ distanceKm: km, paceLabel });
        lastBroadcastAt = now;
        lastBroadcastKm = km;

        if (isSubscribed) {
            try {
                await channel.track(pendingPayload);
            } catch {
                // Ignore transient presence error
            }
        }
    }

    async function stopBroadcast() {
        isTracking = false;
        pendingPayload = null;
        lastBroadcastAt = 0;
        lastBroadcastKm = -1;
        if (channel && isSubscribed) {
            try {
                await channel.untrack();
            } catch {
                // Ignore untrack errors
            }
        }
    }

    async function sendCheer({ toUserId, toName }) {
        if (!channel || !isSubscribed || !toUserId) {
            return { ok: false, cooledDown: false };
        }
        const now = Date.now();
        const lastSent = cheerCooldowns.get(toUserId) || 0;
        if (now - lastSent < CHEER_COOLDOWN_MS) {
            return { ok: false, cooledDown: true };
        }

        cheerCooldowns.set(toUserId, now);
        try {
            await channel.send({
                type: 'broadcast',
                event: 'cheer',
                payload: {
                    toUserId,
                    toName: toName || 'Atleta',
                    fromName: getActiveUserName()
                }
            });
            return { ok: true, cooledDown: false };
        } catch {
            return { ok: false, cooledDown: false };
        }
    }

    return {
        connect,
        disconnect,
        startBroadcast,
        updateBroadcast,
        stopBroadcast,
        sendCheer,
        getActiveRunners: () => activeRunners
    };
}
