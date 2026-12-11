// NRC-Style Live GPS Run Tracker Controller

import { formatPaceFromSeconds } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_RUNS_KEY = 'treximo_completed_runs_count';

function haversineKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function formatDuration(totalSeconds) {
    const hrs = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;
    if (hrs > 0) {
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getCompletedRunsCount() {
    return parseInt(localStorage.getItem(LOCAL_RUNS_KEY) || '0', 10) || 0;
}

export function createRunTrackerController({
    supabase,
    isDemoMode,
    getCurrentUser,
    getActiveGroupCode,
    onClose,
    onFinishRun
}) {
    const backBtn = document.getElementById('runBackBtn');
    const gpsStatusEl = document.getElementById('runGpsStatus');
    const distanceEl = document.getElementById('runDistanceValue');
    const timerEl = document.getElementById('runTimerValue');
    const paceEl = document.getElementById('runPaceValue');
    const startPauseBtn = document.getElementById('runStartPauseBtn');
    const finishBtn = document.getElementById('runFinishBtn');
    const simStepBtn = document.getElementById('runSimStepBtn');

    let isRunning = false;
    let elapsedSeconds = 0;
    let distanceKm = 0;
    let lastCoords = null;
    let tickInterval = null;
    let geoWatchId = null;

    function updateDisplay() {
        if (distanceEl) distanceEl.textContent = distanceKm.toFixed(2);
        if (timerEl) timerEl.textContent = formatDuration(elapsedSeconds);

        if (paceEl) {
            if (distanceKm >= 0.05 && elapsedSeconds > 0) {
                const paceSec = Math.round(elapsedSeconds / distanceKm);
                paceEl.textContent = `${formatPaceFromSeconds(Math.min(paceSec, 3599))} /km`;
            } else {
                paceEl.textContent = '--:-- /km';
            }
        }
    }

    function setGpsBadge(text, active = false) {
        if (!gpsStatusEl) return;
        gpsStatusEl.textContent = text;
        gpsStatusEl.classList.toggle('is-active', active);
    }

    function startGeoWatch() {
        if (!navigator.geolocation) {
            setGpsBadge('SEM GPS · MODO MANUAL', false);
            return;
        }

        setGpsBadge('A LOCALIZAR GPS...', false);
        geoWatchId = navigator.geolocation.watchPosition(
            (pos) => {
                setGpsBadge('GPS ATIVO', true);
                const { latitude, longitude, accuracy } = pos.coords;
                // Filter noisy low-accuracy fixes
                if (accuracy && accuracy > 45) return;

                if (lastCoords && isRunning) {
                    const delta = haversineKm(
                        lastCoords.latitude,
                        lastCoords.longitude,
                        latitude,
                        longitude
                    );
                    if (delta >= 0.005 && delta < 0.5) {
                        distanceKm += delta;
                        updateDisplay();
                    }
                }
                lastCoords = { latitude, longitude };
            },
            () => {
                setGpsBadge('GPS INDISPONÍVEL · USA +0.25 KM', false);
            },
            { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
        );
    }

    function stopGeoWatch() {
        if (geoWatchId !== null && navigator.geolocation) {
            navigator.geolocation.clearWatch(geoWatchId);
            geoWatchId = null;
        }
    }

    function stopTicker() {
        if (tickInterval) {
            clearInterval(tickInterval);
            tickInterval = null;
        }
    }

    function updateControlsUI() {
        if (startPauseBtn) {
            startPauseBtn.textContent = isRunning
                ? 'PAUSA'
                : elapsedSeconds > 0
                  ? 'RETOMAR'
                  : 'INICIAR';
            startPauseBtn.classList.toggle('is-running', isRunning);
        }
        if (finishBtn) {
            finishBtn.classList.toggle('hidden', elapsedSeconds === 0 && distanceKm === 0);
        }
    }

    function startRun() {
        if (isRunning) return;
        isRunning = true;
        lastCoords = null;
        startGeoWatch();
        stopTicker();
        tickInterval = setInterval(() => {
            elapsedSeconds++;
            updateDisplay();
        }, 1000);
        updateControlsUI();
    }

    function pauseRun() {
        isRunning = false;
        stopTicker();
        stopGeoWatch();
        updateControlsUI();
    }

    function reset() {
        pauseRun();
        elapsedSeconds = 0;
        distanceKm = 0;
        lastCoords = null;
        setGpsBadge('PRONTO PARA CORRER', false);
        updateDisplay();
        updateControlsUI();
    }

    if (startPauseBtn) {
        startPauseBtn.addEventListener('click', () => {
            if (isRunning) pauseRun();
            else startRun();
        });
    }

    if (simStepBtn) {
        simStepBtn.addEventListener('click', () => {
            if (!isRunning && elapsedSeconds === 0) {
                startRun();
            }
            distanceKm += 0.25;
            elapsedSeconds += 78; // ~5:12/km pace simulation
            updateDisplay();
            updateControlsUI();
        });
    }

    if (backBtn) {
        backBtn.addEventListener('click', () => {
            reset();
            onClose();
        });
    }

    if (finishBtn) {
        finishBtn.addEventListener('click', async () => {
            pauseRun();
            const finalKm = Number(distanceKm.toFixed(2));
            const finalSec = elapsedSeconds;
            const avgPaceSec = finalKm >= 0.05 ? Math.round(finalSec / finalKm) : 315;
            const paceLabel = `${formatPaceFromSeconds(Math.min(avgPaceSec, 3599)) || '05:15'}/KM`;

            // Track local achievement count
            const prevRuns = getCompletedRunsCount();
            localStorage.setItem(LOCAL_RUNS_KEY, String(prevRuns + 1));

            if (!isDemoMode() && supabase) {
                try {
                    const user = getCurrentUser();
                    await supabase.from('runs').insert([
                        {
                            user_id: user?.id || null,
                            group_code: getActiveGroupCode(),
                            distance_km: finalKm,
                            duration_sec: finalSec,
                            avg_pace_sec: avgPaceSec
                        }
                    ]);
                } catch (err) {
                    console.warn('Tabela runs indisponível (guardado localmente):', err);
                }
            }

            const summary = {
                distanceKm: finalKm,
                durationSec: finalSec,
                paceLabel
            };

            reset();
            showToast(`Corrida registada: ${finalKm.toFixed(2)} KM!`, 3000, 'volt');
            onFinishRun(summary);
        });
    }

    return {
        open: () => reset(),
        reset
    };
}
