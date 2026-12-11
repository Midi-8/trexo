// NRC-Style Live GPS Run Tracker & Strava-Style Route Tracing

import { formatPaceFromSeconds } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_RUNS_KEY = 'treximo_completed_runs_count';
const LOCAL_RUN_HISTORY_KEY = 'treximo_run_history_v1';

// Realistic scenic Lisbon / Parque Eduardo VII demo loop for desktop testing
const DEMO_LOOP_COORDS = [
    { lat: 38.7285, lng: -9.1525 },
    { lat: 38.7302, lng: -9.1538 },
    { lat: 38.7321, lng: -9.1544 },
    { lat: 38.7335, lng: -9.1530 },
    { lat: 38.7341, lng: -9.1508 },
    { lat: 38.7330, lng: -9.1489 },
    { lat: 38.7312, lng: -9.1481 },
    { lat: 38.7294, lng: -9.1488 },
    { lat: 38.7281, lng: -9.1502 },
    { lat: 38.7276, lng: -9.1518 },
    { lat: 38.7285, lng: -9.1525 }
];

const STARTER_RUN_HISTORY = [
    {
        id: 'run-demo-1',
        distanceKm: 6.4,
        durationSec: 1996,
        paceLabel: '05:12/KM',
        createdAt: new Date(Date.now() - 1 * 86400 * 1000).toISOString(),
        routePoints: DEMO_LOOP_COORDS.slice(0, 9)
    },
    {
        id: 'run-demo-2',
        distanceKm: 5.0,
        durationSec: 1525,
        paceLabel: '05:05/KM',
        createdAt: new Date(Date.now() - 3 * 86400 * 1000).toISOString(),
        routePoints: DEMO_LOOP_COORDS.slice(0, 7)
    },
    {
        id: 'run-demo-3',
        distanceKm: 10.2,
        durationSec: 3264,
        paceLabel: '05:20/KM',
        createdAt: new Date(Date.now() - 5 * 86400 * 1000).toISOString(),
        routePoints: DEMO_LOOP_COORDS
    }
];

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
        if (!raw) return [...STARTER_RUN_HISTORY];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [...STARTER_RUN_HISTORY];
    } catch {
        return [...STARTER_RUN_HISTORY];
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
 * Renders a crisp Strava-style neon Volt SVG polyline into an <svg> element.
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

    svgEl.innerHTML = `
        <path d="${d}" fill="none" stroke="rgba(202, 255, 51, 0.28)" stroke-width="${strokeWidth * 2.4}" stroke-linecap="round" stroke-linejoin="round" />
        <path d="${d}" fill="none" stroke="#CAFF33" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />
        ${
            showDots
                ? `<circle cx="${start.x.toFixed(1)}" cy="${start.y.toFixed(1)}" r="${strokeWidth * 1.1}" fill="#FFFFFF" />
                   <circle cx="${end.x.toFixed(1)}" cy="${end.y.toFixed(1)}" r="${strokeWidth * 1.35}" fill="#CAFF33" stroke="#0A0A0A" stroke-width="1.5" />`
                : ''
        }
    `;
}

/**
 * Draws a Strava-style route trace directly onto an HTML5 Canvas (for 1080x1920 Stories).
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

    // Outer Volt glow
    tracePath();
    ctx.strokeStyle = 'rgba(202, 255, 51, 0.28)';
    ctx.lineWidth = 20;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Crisp core Volt route line
    tracePath();
    ctx.strokeStyle = '#CAFF33';
    ctx.lineWidth = 8;
    ctx.stroke();

    // Start & End markers
    const start = projected[0];
    const end = projected[projected.length - 1];

    ctx.beginPath();
    ctx.arc(start.x, start.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(end.x, end.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = '#CAFF33';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0A0A0A';
    ctx.stroke();

    ctx.restore();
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
    const routeSvgEl = document.getElementById('runRouteSvg');
    const routeEmptyEl = document.getElementById('runRouteEmpty');
    const startPauseBtn = document.getElementById('runStartPauseBtn');
    const finishBtn = document.getElementById('runFinishBtn');
    const simStepBtn = document.getElementById('runSimStepBtn');

    let isRunning = false;
    let elapsedSeconds = 0;
    let distanceKm = 0;
    let lastCoords = null;
    let routePoints = [];
    let demoStepIdx = 0;
    let tickInterval = null;
    let geoWatchId = null;

    function updateRouteDisplay() {
        const hasRoute = routePoints.length >= 2;
        if (routeEmptyEl) routeEmptyEl.classList.toggle('hidden', hasRoute);
        renderRouteSvg(routeSvgEl, routePoints, { strokeWidth: 3.5, showDots: true });
    }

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
        updateRouteDisplay();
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
                if (accuracy && accuracy > 45) return;

                if (isRunning) {
                    if (lastCoords) {
                        const delta = haversineKm(
                            lastCoords.latitude,
                            lastCoords.longitude,
                            latitude,
                            longitude
                        );
                        if (delta >= 0.005 && delta < 0.5) {
                            distanceKm += delta;
                            routePoints.push({ lat: latitude, lng: longitude });
                            updateDisplay();
                        }
                    } else {
                        routePoints.push({ lat: latitude, lng: longitude });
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
        routePoints = [];
        demoStepIdx = 0;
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
            if (routePoints.length === 0) {
                routePoints.push(DEMO_LOOP_COORDS[0]);
                demoStepIdx = 1;
            }
            const nextPt = DEMO_LOOP_COORDS[demoStepIdx % DEMO_LOOP_COORDS.length];
            routePoints.push({
                lat: nextPt.lat + (Math.random() - 0.5) * 0.00025,
                lng: nextPt.lng + (Math.random() - 0.5) * 0.00025
            });
            demoStepIdx++;
            distanceKm += 0.25;
            elapsedSeconds += 78;
            setGpsBadge('TRAÇADO GPS ATIVO', true);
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
            const finalRoute = [...routePoints];

            const prevRuns = getCompletedRunsCount();
            localStorage.setItem(LOCAL_RUNS_KEY, String(prevRuns + 1));

            const runRecord = {
                id: `run-${Date.now()}`,
                distanceKm: finalKm,
                durationSec: finalSec,
                paceLabel,
                routePoints: finalRoute,
                createdAt: new Date().toISOString()
            };
            saveRunToHistory(runRecord);

            if (!isDemoMode() && supabase) {
                try {
                    const user = getCurrentUser();
                    await supabase.from('runs').insert([
                        {
                            user_id: user?.id || null,
                            group_code: getActiveGroupCode(),
                            distance_km: finalKm,
                            duration_sec: finalSec,
                            avg_pace_sec: avgPaceSec,
                            route_points: finalRoute
                        }
                    ]);
                } catch (err) {
                    console.warn('Corrida guardada localmente:', err);
                }
            }

            reset();
            showToast(`Corrida registada: ${finalKm.toFixed(2)} KM!`, 3000, 'volt');
            onFinishRun(runRecord);
        });
    }

    return {
        open: () => reset(),
        reset
    };
}
