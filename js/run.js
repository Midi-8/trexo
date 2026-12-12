// NRC-Style Live GPS Run Tracker & Route Tracing + Wake Lock + Splits + GPX + BeReal Alert

import { formatPaceFromSeconds } from './supabase.js';
import { playCheerChime } from './live-run.js';
import { showToast } from './ui.js';
import { geoService, haversineKm } from './services/geoService.js';
import { notificationService } from './services/notificationService.js';
import { timerService } from './services/timerService.js';

const LOCAL_RUNS_KEY = 'trexo_completed_runs_count';
const LOCAL_RUN_HISTORY_KEY = 'trexo_run_history_v1';
const ACTIVE_RUN_AUTOSAVE_KEY = 'trexo_active_run_autosave_v1';
const AUTOSAVE_MAX_AGE_MS = 4 * 60 * 60 * 1000;
const AUTO_PAUSE_IDLE_MS = 6500;
const MIN_MOVE_SPEED_MPS = 0.6;
const CURRENT_PACE_WINDOW_MS = 28000;
const MAX_ROUTE_POINTS = 1200;
const HOLD_TO_FINISH_MS = 1100;

function escapeXml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function downsampleRoutePoints(points, maxPoints = MAX_ROUTE_POINTS) {
    if (!Array.isArray(points) || points.length <= maxPoints) return points || [];
    const step = (points.length - 1) / (maxPoints - 1);
    const sampled = [];
    for (let i = 0; i < maxPoints - 1; i++) {
        sampled.push(points[Math.round(i * step)]);
    }
    sampled.push(points[points.length - 1]);
    return sampled;
}

export function clearAutosavedRun() {
    try {
        localStorage.removeItem(ACTIVE_RUN_AUTOSAVE_KEY);
    } catch {
        // Ignore storage errors
    }
}

export function getPendingAutosavedRun() {
    try {
        const raw = localStorage.getItem(ACTIVE_RUN_AUTOSAVE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        const ageMs = Date.now() - Number(parsed.savedAt || 0);
        if (ageMs < 0 || ageMs > AUTOSAVE_MAX_AGE_MS) {
            clearAutosavedRun();
            return null;
        }
        const elapsed = Number(parsed.elapsedSeconds) || 0;
        const dist = Number(parsed.distanceKm) || 0;
        if (elapsed < 15 && dist < 0.05) return null;
        return {
            elapsedSeconds: elapsed,
            distanceKm: dist,
            routePoints: Array.isArray(parsed.routePoints) ? parsed.routePoints : [],
            splits: Array.isArray(parsed.splits) ? parsed.splits : [],
            lastSplitKm: Number(parsed.lastSplitKm) || 0,
            lastSplitElapsedSec: Number(parsed.lastSplitElapsedSec) || 0,
            savedAt: Number(parsed.savedAt) || Date.now()
        };
    } catch {
        return null;
    }
}

export function formatDuration(totalSeconds) {
    const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    if (hrs > 0) {
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function getCompletedRunsCount() {
    return parseInt(localStorage.getItem(LOCAL_RUNS_KEY) || '0', 10) || 0;
}

export function getRunHistory() {
    try {
        const raw = localStorage.getItem(LOCAL_RUN_HISTORY_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((r) => !String(r?.id || '').startsWith('run-demo-'));
    } catch {
        return [];
    }
}

function saveRunToHistory(runEntry) {
    try {
        const current = getRunHistory();
        const next = [runEntry, ...current].slice(0, 30);
        localStorage.setItem(LOCAL_RUN_HISTORY_KEY, JSON.stringify(next));
    } catch {
        // Ignore quota errors
    }
}

/**
 * Normalizes GPS {lat, lng} points into [x, y] coordinates fitting inside a target rectangle.
 */
export function projectRoutePoints(points, width, height, padding = 16) {
    if (!Array.isArray(points) || points.length < 2) return [];

    let minLat = Infinity,
        maxLat = -Infinity,
        minLng = Infinity,
        maxLng = -Infinity;

    points.forEach((p) => {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
    });

    const spanLng = Math.max(maxLng - minLng, 0.0005);
    const spanLat = Math.max(maxLat - minLat, 0.0005);
    const innerW = Math.max(1, width - padding * 2);
    const innerH = Math.max(1, height - padding * 2);
    const scale = Math.min(innerW / spanLng, innerH / spanLat);

    const offsetX = (width - spanLng * scale) / 2;
    const offsetY = (height - spanLat * scale) / 2;

    return points.map((p) => ({
        x: offsetX + (p.lng - minLng) * scale,
        y: height - (offsetY + (p.lat - minLat) * scale)
    }));
}

/**
 * Renders a crisp neon Volt SVG polyline into an <svg> element.
 */
export function renderRouteSvg(svgEl, points, { strokeWidth = 3.5, showDots = true } = {}) {
    if (!svgEl) return;
    const vb = svgEl.getAttribute('viewBox') || '0 0 240 120';
    const [, , wStr, hStr] = vb.split(/\s+/);
    const w = Number(wStr) || 240;
    const h = Number(hStr) || 120;

    const projected = projectRoutePoints(points, w, h, Math.max(12, strokeWidth * 3));
    if (projected.length < 2) {
        svgEl.innerHTML = '';
        return;
    }

    const d = projected
        .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
        .join(' ');
    const start = projected[0];
    const end = projected[projected.length - 1];

    const gradId = `routeGrad-${Math.random().toString(36).slice(2, 8)}`;

    svgEl.innerHTML = `
        <defs>
            <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#A818FF" />
                <stop offset="50%" stop-color="#145EFF" />
                <stop offset="100%" stop-color="#00D68F" />
            </linearGradient>
        </defs>
        <path d="${d}" fill="none" stroke="rgba(20, 94, 255, 0.30)" stroke-width="${strokeWidth * 2.5}" stroke-linecap="round" stroke-linejoin="round" />
        <path d="${d}" fill="none" stroke="url(#${gradId})" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />
        ${
            showDots
                ? `<circle cx="${start.x.toFixed(1)}" cy="${start.y.toFixed(1)}" r="${strokeWidth * 1.1}" fill="#A818FF" stroke="#FAFAF9" stroke-width="1.2" />
                   <circle cx="${end.x.toFixed(1)}" cy="${end.y.toFixed(1)}" r="${strokeWidth * 1.35}" fill="#00D68F" stroke="#0B0F17" stroke-width="1.5" />`
                : ''
        }
    `;
}

/**
 * Draws a GPS route trace directly onto an HTML5 Canvas (for 1080x1920 Stories).
 */
export function drawRouteOnCanvas(ctx, points, { x, y, width, height }) {
    const projected = projectRoutePoints(points, width, height, 28);
    if (projected.length < 2) return;

    ctx.save();
    ctx.translate(x, y);

    const tracePath = () => {
        ctx.beginPath();
        projected.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
        });
    };

    const routeGrad = ctx.createLinearGradient(0, 0, width, 0);
    routeGrad.addColorStop(0, '#A818FF');
    routeGrad.addColorStop(0.5, '#145EFF');
    routeGrad.addColorStop(1, '#00D68F');

    // Outer Cobalt Blue glow
    tracePath();
    ctx.strokeStyle = 'rgba(20, 94, 255, 0.32)';
    ctx.lineWidth = 20;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Crisp Aurora tricolor core route line
    tracePath();
    ctx.strokeStyle = routeGrad;
    ctx.lineWidth = 8;
    ctx.stroke();

    // Start & End markers
    const start = projected[0];
    const end = projected[projected.length - 1];

    ctx.beginPath();
    ctx.arc(start.x, start.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#A818FF';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#FAFAF9';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(end.x, end.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#00D68F';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0B0F17';
    ctx.stroke();

    ctx.restore();
}

/**
 * Exports a recorded GPS run as a standard GPX 1.1 XML file (Strava / Garmin / Apple Health compatible).
 */
export function exportRunToGpx(run) {
    const points = Array.isArray(run?.routePoints) ? run.routePoints : [];
    if (points.length < 2) {
        showToast('Sem pontos GPS suficientes para exportar GPX.', 2600, 'error');
        return;
    }

    const endMs = run?.createdAt ? new Date(run.createdAt).getTime() : Date.now();
    const durationMs = Math.max(1000, (Number(run?.durationSec) || points.length * 5) * 1000);
    const startMs = endMs - durationMs;

    const trkpts = points
        .map((pt, idx) => {
            const ratio = points.length > 1 ? idx / (points.length - 1) : 0;
            const isoTime = new Date(startMs + Math.round(ratio * durationMs)).toISOString();
            const lat = Number(pt.lat).toFixed(6);
            const lon = Number(pt.lng).toFixed(6);
            return `      <trkpt lat="${lat}" lon="${lon}"><time>${isoTime}</time></trkpt>`;
        })
        .join('\n');

    const dateTag = new Date(endMs).toISOString().slice(0, 10);
    const safePace = escapeXml(run?.paceLabel || '--:--/KM');
    const gpxXml = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="trexo" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Trexo ${Number(run?.distanceKm || 0).toFixed(2)} km</name>
    <time>${new Date(startMs).toISOString()}</time>
  </metadata>
  <trk>
    <name>Corrida Trexo (${safePace})</name>
    <type>running</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

    const blob = new Blob([gpxXml], { type: 'application/gpx+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trexo-corrida-${dateTag}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('GPX exportado.', 2400, 'volt');
}

export function createRunTrackerController({
    supabase,
    getCurrentUser,
    getActiveGroupCode,
    getCustomMission,
    liveRunController,
    onClose,
    onFinishRun,
    onBeRealAlert
}) {
    const backBtn = document.getElementById('runBackBtn');
    const gpsStatusEl = document.getElementById('runGpsStatus');
    const distanceEl = document.getElementById('runDistanceValue');
    const timerEl = document.getElementById('runTimerValue');
    const paceBoxEl = document.getElementById('runPaceBox');
    const paceLabelEl = document.getElementById('runPaceLabel');
    const paceEl = document.getElementById('runPaceValue');
    const routeSvgEl = document.getElementById('runRouteSvg');
    const routeEmptyEl = document.getElementById('runRouteEmpty');
    const startPauseBtn = document.getElementById('runStartPauseBtn');
    const finishBtn = document.getElementById('runFinishBtn');
    const finishLabelEl = finishBtn?.querySelector('.run-finish-label') || finishBtn;
    const simBeRealBtn = document.getElementById('runSimBeRealBtn');
    const beRealStatusPill = document.getElementById('runBeRealStatus');

    let isRunning = false;
    let isAutoPaused = false;
    let elapsedSeconds = 0;
    let distanceKm = 0;
    let lastCoords = null;
    let lastCoordTs = 0;
    let lastMovedAt = 0;
    let lastTickMs = 0;
    let lastAutosaveAt = 0;
    let lastRenderedRouteLen = -1;
    let paceMode = 'avg';
    let recentSamples = [];
    let routePoints = [];
    let splits = [];
    let lastSplitKm = 0;
    let lastSplitElapsedSec = 0;
    let tickInterval = null;
    let geoWatchHandle = null;
    let wakeLock = null;
    let holdTimer = null;

    function saveAutosaveSnapshot() {
        if (elapsedSeconds <= 0 && distanceKm <= 0) return;
        try {
            localStorage.setItem(
                ACTIVE_RUN_AUTOSAVE_KEY,
                JSON.stringify({
                    elapsedSeconds,
                    distanceKm: Number(distanceKm.toFixed(4)),
                    routePoints: downsampleRoutePoints(routePoints, MAX_ROUTE_POINTS),
                    splits,
                    lastSplitKm,
                    lastSplitElapsedSec,
                    savedAt: Date.now()
                })
            );
            lastAutosaveAt = Date.now();
        } catch {
            // Ignore storage quota errors
        }
    }

    function getLiveTelemetrySnapshot() {
        const paceFormatted = getCurrentPaceLabel();
        return {
            distanceKm: Number(distanceKm.toFixed(2)),
            elapsedSeconds,
            paceLabel: paceFormatted,
            fromActiveRun: isRunning || elapsedSeconds > 0
        };
    }

    const beRealScheduler = timerService.createBeRealScheduler({
        expectedDurationSec: 1800,
        minRatio: 0.3,
        maxRatio: 0.75,
        onTrigger: ({ challenge, triggeredAt }) => {
            updateBeRealStatusUI('Alerta disparado!');
            notificationService.notifyBeRealAlert({
                title: 'Hora do Trexo!',
                body: `${challenge.prompt} Tens 01:00.`
            });
            onBeRealAlert?.({
                challenge,
                triggeredAt,
                telemetry: getLiveTelemetrySnapshot()
            });
        }
    });

    function updateBeRealStatusUI(customText = '') {
        if (!beRealStatusPill) return;
        if (customText) {
            beRealStatusPill.textContent = customText;
            beRealStatusPill.classList.remove('hidden');
            return;
        }
        if (isRunning && !beRealScheduler.hasTriggered()) {
            beRealStatusPill.textContent = 'Alerta Trexo armado';
            beRealStatusPill.classList.remove('hidden');
        } else if (beRealScheduler.hasTriggered()) {
            beRealStatusPill.textContent = 'Momento Trexo disparado';
            beRealStatusPill.classList.remove('hidden');
        } else {
            beRealStatusPill.classList.add('hidden');
        }
    }

    async function requestWakeLock() {
        if (!navigator.wakeLock?.request || wakeLock) return;
        try {
            wakeLock = await navigator.wakeLock.request('screen');
            wakeLock.addEventListener?.('release', () => {
                wakeLock = null;
            });
        } catch {
            wakeLock = null;
        }
    }

    function releaseWakeLock() {
        if (!wakeLock) return;
        wakeLock.release().catch(() => {});
        wakeLock = null;
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && isRunning) {
            requestWakeLock();
        } else if (document.visibilityState === 'hidden' && (isRunning || elapsedSeconds > 0)) {
            saveAutosaveSnapshot();
        }
    });

    window.addEventListener('pagehide', () => {
        if (isRunning || elapsedSeconds > 0) {
            saveAutosaveSnapshot();
        }
    });

    function getCurrentPaceLabel() {
        if (distanceKm >= 0.05 && elapsedSeconds > 0) {
            const paceSec = Math.round(elapsedSeconds / distanceKm);
            return `${formatPaceFromSeconds(Math.min(paceSec, 3599))} /km`;
        }
        return '--:-- /km';
    }

    function getInstantPaceLabel() {
        if (isAutoPaused) return '--:-- /km';
        const now = Date.now();
        while (recentSamples.length > 2 && now - recentSamples[0].ts > CURRENT_PACE_WINDOW_MS) {
            recentSamples.shift();
        }
        if (recentSamples.length >= 2) {
            const first = recentSamples[0];
            const last = recentSamples[recentSamples.length - 1];
            const dKm = last.km - first.km;
            const dSec = (last.ts - first.ts) / 1000;
            if (dKm >= 0.015 && dSec >= 3) {
                const paceSec = Math.round(dSec / dKm);
                return `${formatPaceFromSeconds(Math.min(Math.max(paceSec, 120), 3599))} /km`;
            }
        }
        return getCurrentPaceLabel();
    }

    function togglePaceMode() {
        paceMode = paceMode === 'avg' ? 'current' : 'avg';
        if (paceLabelEl) {
            paceLabelEl.textContent = paceMode === 'current' ? 'PACE ATUAL' : 'PACE MÉDIO';
        }
        if (paceBoxEl) {
            paceBoxEl.classList.toggle('is-current-pace', paceMode === 'current');
        }
        notificationService.impact('light');
        updateDisplay();
    }

    if (paceBoxEl) {
        paceBoxEl.addEventListener('click', togglePaceMode);
        paceBoxEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                togglePaceMode();
            }
        });
    }

    function checkKmSplits() {
        const crossedKm = Math.floor(distanceKm);
        while (crossedKm > lastSplitKm) {
            const kmNum = lastSplitKm + 1;
            const splitSec = Math.max(1, elapsedSeconds - lastSplitElapsedSec);
            lastSplitKm = kmNum;
            lastSplitElapsedSec = elapsedSeconds;
            splits.push({ km: kmNum, splitSec, cumSec: elapsedSeconds });

            notificationService.impact('heavy');
            showToast(
                `KM ${kmNum} · ${formatPaceFromSeconds(splitSec)}/km`,
                2800,
                'volt'
            );
        }
    }

    function updateRouteDisplay(force = false) {
        if (!force && routePoints.length === lastRenderedRouteLen) return;
        lastRenderedRouteLen = routePoints.length;
        const hasRoute = routePoints.length >= 2;
        if (routeEmptyEl) routeEmptyEl.classList.toggle('hidden', hasRoute);
        renderRouteSvg(routeSvgEl, downsampleRoutePoints(routePoints, 400), {
            strokeWidth: 3.5,
            showDots: true
        });
    }

    function updateDisplay({ forceRoute = false } = {}) {
        if (distanceEl) distanceEl.textContent = distanceKm.toFixed(2);
        if (timerEl) timerEl.textContent = formatDuration(elapsedSeconds);

        const avgPaceLabel = getCurrentPaceLabel();
        const displayPaceLabel = paceMode === 'current' ? getInstantPaceLabel() : avgPaceLabel;
        if (paceEl) {
            paceEl.textContent = displayPaceLabel;
        }
        updateRouteDisplay(forceRoute);

        if (isRunning && !isAutoPaused && liveRunController) {
            liveRunController.updateBroadcast({
                distanceKm,
                paceLabel: avgPaceLabel.replace(/\s+/g, '').toUpperCase()
            });
        }
    }

    function setGpsBadge(text, active = false, paused = false) {
        if (!gpsStatusEl) return;
        gpsStatusEl.textContent = text;
        gpsStatusEl.classList.toggle('is-active', active);
        gpsStatusEl.classList.toggle('is-paused', paused);
    }

    function startGeoWatch() {
        if (!geoService.isSupported()) {
            setGpsBadge('SEM GPS NESTE DISPOSITIVO', false);
            return;
        }

        setGpsBadge('A LOCALIZAR GPS...', false);
        geoWatchHandle = geoService.watchPosition(
            ({ latitude, longitude, accuracy, speed, timestamp }) => {
                if (!isAutoPaused) {
                    setGpsBadge('GPS ATIVO', true, false);
                }
                if (accuracy && accuracy > 45) return;

                const now = Number(timestamp) || Date.now();
                if (isRunning) {
                    if (lastCoords) {
                        const delta = haversineKm(
                            lastCoords.latitude,
                            lastCoords.longitude,
                            latitude,
                            longitude
                        );
                        const deltaSec = Math.max(0.5, (now - (lastCoordTs || now - 1000)) / 1000);
                        const derivedSpeedMps =
                            typeof speed === 'number' && speed >= 0
                                ? speed
                                : (delta * 1000) / deltaSec;

                        if (delta >= 0.005 && delta < 0.5) {
                            distanceKm += delta;
                            routePoints.push({ lat: latitude, lng: longitude });
                            if (routePoints.length > MAX_ROUTE_POINTS + 200) {
                                routePoints = downsampleRoutePoints(routePoints, MAX_ROUTE_POINTS);
                                lastRenderedRouteLen = -1;
                            }
                            recentSamples.push({ ts: now, km: distanceKm });
                            while (
                                recentSamples.length > 2 &&
                                now - recentSamples[0].ts > CURRENT_PACE_WINDOW_MS
                            ) {
                                recentSamples.shift();
                            }

                            if (derivedSpeedMps >= MIN_MOVE_SPEED_MPS) {
                                lastMovedAt = now;
                                if (isAutoPaused) {
                                    isAutoPaused = false;
                                    setGpsBadge('GPS ATIVO', true, false);
                                    notificationService.impact('light');
                                    showToast('Corrida retomada.', 1800, 'volt');
                                }
                            }

                            checkKmSplits();
                            updateDisplay();
                        } else if (typeof speed === 'number' && speed >= MIN_MOVE_SPEED_MPS) {
                            lastMovedAt = now;
                            if (isAutoPaused) {
                                isAutoPaused = false;
                                setGpsBadge('GPS ATIVO', true, false);
                            }
                        }
                    } else {
                        routePoints.push({ lat: latitude, lng: longitude });
                        recentSamples.push({ ts: now, km: distanceKm });
                        lastMovedAt = now;
                    }
                }
                lastCoords = { latitude, longitude };
                lastCoordTs = now;
            },
            () => {
                setGpsBadge('GPS INDISPONÍVEL', false, false);
            }
        );
    }

    function stopGeoWatch() {
        if (geoWatchHandle) {
            geoService.clearWatch(geoWatchHandle);
            geoWatchHandle = null;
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
        isAutoPaused = false;
        lastCoords = null;
        lastCoordTs = 0;
        lastMovedAt = Date.now();
        lastTickMs = Date.now();
        recentSamples = [{ ts: Date.now(), km: distanceKm }];
        beRealScheduler.arm();
        notificationService.requestPermission();
        notificationService.impact('medium');
        startGeoWatch();
        requestWakeLock();
        stopTicker();
        tickInterval = setInterval(() => {
            const now = Date.now();
            const deltaSec = Math.max(1, Math.min(30, Math.round((now - lastTickMs) / 1000)));
            lastTickMs = now;

            const hasStartedMoving = distanceKm >= 0.03 && routePoints.length >= 2;
            if (hasStartedMoving && lastMovedAt > 0 && now - lastMovedAt >= AUTO_PAUSE_IDLE_MS) {
                if (!isAutoPaused) {
                    isAutoPaused = true;
                    setGpsBadge('PAUSA AUTO', false, true);
                    saveAutosaveSnapshot();
                }
                updateDisplay();
                return;
            }

            elapsedSeconds += deltaSec;
            updateDisplay();
            const customPrompt = typeof getCustomMission === 'function' ? getCustomMission() : '';
            for (let i = 0; i < deltaSec; i++) {
                beRealScheduler.tickActiveSecond(customPrompt);
            }
            if (now - lastAutosaveAt >= 10000) {
                saveAutosaveSnapshot();
            }
        }, 1000);
        updateControlsUI();
        updateBeRealStatusUI();
        saveAutosaveSnapshot();
        liveRunController?.startBroadcast({
            distanceKm,
            paceLabel: getCurrentPaceLabel().replace(/\s+/g, '').toUpperCase()
        });
    }

    function pauseRun() {
        isRunning = false;
        isAutoPaused = false;
        stopTicker();
        stopGeoWatch();
        releaseWakeLock();
        saveAutosaveSnapshot();
        updateControlsUI();
        updateBeRealStatusUI();
    }

    function cancelHoldFinish() {
        if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
        }
        if (finishBtn) finishBtn.classList.remove('is-holding');
        if (finishLabelEl) finishLabelEl.textContent = 'Segurar para Terminar';
    }

    function reset() {
        cancelHoldFinish();
        pauseRun();
        clearAutosavedRun();
        liveRunController?.stopBroadcast();
        beRealScheduler.reset();
        elapsedSeconds = 0;
        distanceKm = 0;
        lastCoords = null;
        lastCoordTs = 0;
        lastMovedAt = 0;
        lastAutosaveAt = 0;
        isAutoPaused = false;
        recentSamples = [];
        routePoints = [];
        splits = [];
        lastSplitKm = 0;
        lastSplitElapsedSec = 0;
        setGpsBadge('PRONTO PARA CORRER', false, false);
        updateBeRealStatusUI();
        updateDisplay({ forceRoute: true });
        updateControlsUI();
    }

    function restoreFromAutosave(snapshot) {
        if (!snapshot) return;
        cancelHoldFinish();
        stopTicker();
        stopGeoWatch();
        releaseWakeLock();
        isRunning = false;
        isAutoPaused = false;
        elapsedSeconds = Number(snapshot.elapsedSeconds) || 0;
        distanceKm = Number(snapshot.distanceKm) || 0;
        routePoints = Array.isArray(snapshot.routePoints)
            ? downsampleRoutePoints(snapshot.routePoints, MAX_ROUTE_POINTS)
            : [];
        splits = Array.isArray(snapshot.splits) ? [...snapshot.splits] : [];
        lastSplitKm = Number(snapshot.lastSplitKm) || Math.floor(distanceKm);
        lastSplitElapsedSec = Number(snapshot.lastSplitElapsedSec) || 0;
        lastCoords = null;
        lastCoordTs = 0;
        lastMovedAt = Date.now();
        recentSamples = [];
        setGpsBadge('CORRIDA RECUPERADA', false, true);
        updateBeRealStatusUI();
        updateDisplay({ forceRoute: true });
        updateControlsUI();
    }

    if (simBeRealBtn) {
        simBeRealBtn.addEventListener('click', () => {
            // Auto-start run if user tests "Simular Alerta" directly from PRONTO PARA CORRER
            if (!isRunning && elapsedSeconds === 0) {
                startRun();
            }
            const customPrompt = typeof getCustomMission === 'function' ? getCustomMission() : '';
            beRealScheduler.triggerNow(customPrompt);
        });
    }

    function receiveCheer(fromName) {
        if (!isRunning && elapsedSeconds === 0) return;
        const sender = String(fromName || 'Colega');
        notificationService.impact('medium');
        playCheerChime();
        showToast(`${sender} enviou-te apoio.`, 3000, 'volt');
    }

    if (startPauseBtn) {
        startPauseBtn.addEventListener('click', () => {
            if (isRunning) {
                notificationService.impact('light');
                pauseRun();
            } else {
                startRun();
            }
        });
    }

    if (backBtn) {
        backBtn.addEventListener('click', () => {
            reset();
            onClose();
        });
    }

    async function completeRun() {
        cancelHoldFinish();
        pauseRun();
        liveRunController?.stopBroadcast();

        const finalKm = Number(distanceKm.toFixed(2));
        const finalSec = elapsedSeconds;
        const avgPaceSec = finalKm >= 0.05 ? Math.round(finalSec / finalKm) : 0;
        const paceLabel = avgPaceSec > 0
            ? `${formatPaceFromSeconds(Math.min(avgPaceSec, 3599))}/KM`
            : '--:--/KM';
        const finalRoute = downsampleRoutePoints(routePoints, MAX_ROUTE_POINTS);
        const finalSplits = [...splits];

        const prevRuns = getCompletedRunsCount();
        localStorage.setItem(LOCAL_RUNS_KEY, String(prevRuns + 1));

        const runRecord = {
            id: `run-${Date.now()}`,
            distanceKm: finalKm,
            durationSec: finalSec,
            paceLabel,
            routePoints: finalRoute,
            splits: finalSplits,
            createdAt: new Date().toISOString()
        };
        saveRunToHistory(runRecord);

        if (supabase) {
            try {
                const user = getCurrentUser();
                const basePayload = {
                    user_id: user?.id || null,
                    group_code: getActiveGroupCode(),
                    distance_km: finalKm,
                    duration_sec: finalSec,
                    avg_pace_sec: avgPaceSec,
                    route_points: finalRoute
                };
                const { error } = await supabase.from('runs').insert([
                    { ...basePayload, splits: finalSplits }
                ]);
                if (error && String(error.message || '').includes('splits')) {
                    await supabase.from('runs').insert([basePayload]);
                }
            } catch (err) {
                console.warn('Corrida guardada localmente:', err);
            }
        }

        notificationService.impact('heavy');
        reset();
        showToast(`Corrida guardada · ${finalKm.toFixed(2)} km`, 2800, 'volt');
        onFinishRun(runRecord);
    }

    if (finishBtn) {
        finishBtn.addEventListener('pointerdown', (e) => {
            if (holdTimer) return;
            e.preventDefault();
            finishBtn.classList.add('is-holding');
            if (finishLabelEl) finishLabelEl.textContent = 'A terminar...';
            holdTimer = setTimeout(() => {
                holdTimer = null;
                completeRun();
            }, HOLD_TO_FINISH_MS);
        });

        const abortHold = () => {
            if (!holdTimer) return;
            cancelHoldFinish();
            showToast('Mantém premido para terminar.', 2200, 'light');
        };

        finishBtn.addEventListener('pointerup', abortHold);
        finishBtn.addEventListener('pointerleave', abortHold);
        finishBtn.addEventListener('pointercancel', abortHold);
    }

    return {
        open: () => {
            if (!isRunning && elapsedSeconds === 0) reset();
            else updateDisplay();
        },
        reset,
        restoreFromAutosave,
        discardAutosave: clearAutosavedRun,
        receiveCheer,
        isActive: () => isRunning || elapsedSeconds > 0,
        getLiveTelemetry: getLiveTelemetrySnapshot
    };
}
