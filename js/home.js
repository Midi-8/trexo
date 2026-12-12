// Dynamic Home, Weekly Training Calendar & Captain Editor Controller

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';
import { fetchTrainingWeather } from './weather.js';
import { geoService } from './services/geoService.js';
import { notificationService } from './services/notificationService.js';

const EMPTY_TRAINING = {
    title: '',
    schedule_time: '',
    location: '',
    location_lat: null,
    location_lng: null,
    monthly_km: 0,
    monthly_goal_km: 0,
    mission_text: '',
    torch_holder_name: '',
    torch_updated_at: null
};

export function openTrainingMapsUrl(training) {
    const lat = Number(training?.location_lat);
    const lng = Number(training?.location_lng);
    const hasCoords =
        training?.location_lat != null &&
        training?.location_lng != null &&
        Number.isFinite(lat) &&
        Number.isFinite(lng);

    const loc = String(training?.location || '').trim();
    if (!hasCoords && !loc) return false;

    const query = hasCoords ? `${lat.toFixed(6)},${lng.toFixed(6)}` : encodeURIComponent(loc);
    const url = `https://www.google.com/maps/search/?api=1&query=${query}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
}

function getInitials(name) {
    const parts = String(name || 'AT')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0) return 'AT';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function createHomeDataController({
    supabase,
    getCurrentUser,
    getActiveGroupCode,
    isCurrentUserAdmin
}) {
    const homeHeroTitle = document.getElementById('homeHeroTitle');
    const homeHeroSubtitle = document.getElementById('homeHeroSubtitle');
    const homeWeatherPill = document.getElementById('homeWeatherPill');
    const homeMonthlyKm = document.getElementById('homeMonthlyKm');
    const homeMonthlyGoal = document.getElementById('homeMonthlyGoal');
    const homeProgressFill = document.getElementById('homeProgressFill');
    const homeStreakRow = document.getElementById('homeStreakRow');
    const homeScheduleStrip = document.getElementById('homeScheduleStrip');

    // Admin overview & training editor inputs
    const adminCardTitle = document.getElementById('adminCardTitle');
    const trainingForm = document.getElementById('adminTrainingForm');
    const inputTitle = document.getElementById('trainingTitleInput');
    const inputTime = document.getElementById('trainingTimeInput');
    const inputLocation = document.getElementById('trainingLocationInput');
    const useGpsBtn = document.getElementById('trainingUseGpsBtn');
    const inputMonthlyKm = document.getElementById('trainingMonthlyKmInput');
    const inputGoalKm = document.getElementById('trainingGoalKmInput');
    const inputMission = document.getElementById('trainingMissionInput');
    const saveTrainingBtn = document.getElementById('saveTrainingBtn');

    // Admin weekly schedule creator
    const addScheduleForm = document.getElementById('adminAddScheduleForm');
    const schedDaySelect = document.getElementById('schedDaySelect');
    const schedTimeInput = document.getElementById('schedTimeInput');
    const schedTitleInput = document.getElementById('schedTitleInput');
    const schedLocInput = document.getElementById('schedLocInput');
    const adminScheduleList = document.getElementById('adminScheduleList');

    let currentTraining = { ...EMPTY_TRAINING };
    let currentSchedule = [];
    let currentCheckins = [];
    let selectedScheduleId = null;
    let weatherReqSeq = 0;
    let loadSeq = 0;
    let pendingLocationLat = null;
    let pendingLocationLng = null;

    function updateGpsPinButtonUI() {
        if (!useGpsBtn) return;
        const hasPin = Number.isFinite(pendingLocationLat) && Number.isFinite(pendingLocationLng);
        useGpsBtn.classList.toggle('is-pinned', hasPin);
        useGpsBtn.textContent = hasPin
            ? 'Localização GPS guardada · Atualizar'
            : 'Usar localização atual (GPS)';
    }

    if (useGpsBtn) {
        useGpsBtn.addEventListener('click', async () => {
            useGpsBtn.disabled = true;
            useGpsBtn.textContent = 'A obter GPS...';
            try {
                const pos = await geoService.getCurrentPosition({ timeout: 10000 });
                pendingLocationLat = Number(pos.latitude.toFixed(6));
                pendingLocationLng = Number(pos.longitude.toFixed(6));
                if (inputLocation && !inputLocation.value.trim()) {
                    inputLocation.value = 'Ponto de encontro';
                }
                notificationService.impact('light');
                showToast('Coordenadas do ponto de encontro guardadas.', 2400, 'volt');
            } catch {
                showToast('Não foi possível obter a localização GPS.', 2800, 'error');
            } finally {
                useGpsBtn.disabled = false;
                updateGpsPinButtonUI();
            }
        });
    }

    if (homeHeroSubtitle) {
        const triggerHomeMap = () => {
            if (!homeHeroSubtitle.classList.contains('has-map-link')) return;
            notificationService.impact('light');
            openTrainingMapsUrl(currentTraining);
        };
        homeHeroSubtitle.addEventListener('click', triggerHomeMap);
        homeHeroSubtitle.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                triggerHomeMap();
            }
        });
    }

    function updateWeatherPill(training) {
        if (!homeWeatherPill) return;
        const seq = ++weatherReqSeq;
        if (!training?.location && (training?.location_lat == null || training?.location_lng == null)) {
            homeWeatherPill.classList.add('hidden');
            homeWeatherPill.textContent = '';
            return;
        }
        fetchTrainingWeather({
            location: training.location,
            scheduleTime: training.schedule_time,
            lat: training.location_lat,
            lng: training.location_lng
        }).then((w) => {
            if (seq !== weatherReqSeq) return;
            if (!w) {
                homeWeatherPill.classList.add('hidden');
                return;
            }
            homeWeatherPill.textContent = `${w.tempC}°C · ${w.condition} · ${w.gearTip}`;
            homeWeatherPill.classList.remove('hidden');
        });
    }

    function renderTraining(training) {
        currentTraining = { ...EMPTY_TRAINING, ...(training || {}) };
        const km = Number(currentTraining.monthly_km) || 0;
        const goal = Number(currentTraining.monthly_goal_km) || 0;
        const pct = goal > 0 ? Math.min(100, Math.round((km / goal) * 100)) : 0;
        const displayTitle = currentTraining.title || 'SEM TREINO AGENDADO';
        const subtitleParts = [currentTraining.schedule_time, currentTraining.location].filter(Boolean);

        if (homeHeroTitle) homeHeroTitle.textContent = displayTitle;
        if (homeHeroSubtitle) {
            const isAdmin = typeof isCurrentUserAdmin === 'function' ? isCurrentUserAdmin() : false;
            const hasMapTarget = Boolean(
                currentTraining.location ||
                    (currentTraining.location_lat != null && currentTraining.location_lng != null)
            );
            homeHeroSubtitle.innerHTML = '';
            const textSpan = document.createElement('span');
            textSpan.className = 'home-hero-subtitle-text';
            textSpan.textContent =
                subtitleParts.length > 0
                    ? subtitleParts.join(' · ')
                    : isAdmin
                      ? 'Agenda o próximo treino na gestão do grupo'
                      : 'Sem treino marcado de momento';
            homeHeroSubtitle.appendChild(textSpan);

            if (hasMapTarget) {
                const pin = document.createElement('span');
                pin.className = 'map-pin-inline';
                pin.setAttribute('aria-hidden', 'true');
                pin.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;
                homeHeroSubtitle.appendChild(pin);
                homeHeroSubtitle.classList.add('has-map-link');
                homeHeroSubtitle.setAttribute('role', 'button');
                homeHeroSubtitle.setAttribute('tabindex', '0');
                homeHeroSubtitle.setAttribute('title', 'Abrir direções no mapa');
            } else {
                homeHeroSubtitle.classList.remove('has-map-link');
                homeHeroSubtitle.removeAttribute('role');
                homeHeroSubtitle.removeAttribute('tabindex');
                homeHeroSubtitle.removeAttribute('title');
            }
        }
        if (homeMonthlyKm) {
            homeMonthlyKm.textContent = `${km.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} KM`;
        }
        if (homeMonthlyGoal) {
            homeMonthlyGoal.textContent =
                goal > 0
                    ? pct >= 100
                        ? `Meta atingida · ${goal.toLocaleString('pt-PT')} km`
                        : `Meta ${goal.toLocaleString('pt-PT')} km · ${pct}%`
                    : 'Sem meta definida';
        }
        if (homeProgressFill) {
            homeProgressFill.style.width = `${pct}%`;
        }
        if (adminCardTitle) {
            adminCardTitle.textContent = displayTitle;
        }

        if (inputTitle) inputTitle.value = currentTraining.title || '';
        if (inputTime) inputTime.value = currentTraining.schedule_time || '';
        if (inputLocation) inputLocation.value = currentTraining.location || '';
        pendingLocationLat =
            currentTraining.location_lat != null ? Number(currentTraining.location_lat) : null;
        pendingLocationLng =
            currentTraining.location_lng != null ? Number(currentTraining.location_lng) : null;
        updateGpsPinButtonUI();
        if (inputMonthlyKm) inputMonthlyKm.value = String(km);
        if (inputGoalKm) inputGoalKm.value = goal > 0 ? String(goal) : '';
        if (inputMission) inputMission.value = currentTraining.mission_text || '';
        updateWeatherPill(currentTraining);
    }

    function renderScheduleStrip() {
        if (homeScheduleStrip) {
            homeScheduleStrip.innerHTML = '';
            homeScheduleStrip.classList.toggle('hidden', currentSchedule.length === 0);
            currentSchedule.forEach((slot) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `schedule-pill${slot.id === selectedScheduleId ? ' is-active' : ''}`;

                const day = document.createElement('span');
                day.className = 'schedule-pill-day';
                day.textContent = slot.day_short;

                const time = document.createElement('span');
                time.className = 'schedule-pill-time';
                time.textContent = slot.schedule_time;

                btn.append(day, time);
                btn.addEventListener('click', () => {
                    selectedScheduleId = slot.id;
                    renderTraining({
                        ...currentTraining,
                        title: slot.title,
                        schedule_time: slot.schedule_time,
                        location: slot.location
                    });
                    renderScheduleStrip();
                });
                homeScheduleStrip.appendChild(btn);
            });
        }

        if (adminScheduleList) {
            adminScheduleList.innerHTML = '';
            if (currentSchedule.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'admin-sched-empty';
                empty.textContent = 'Sem treinos no calendário semanal.';
                adminScheduleList.appendChild(empty);
                return;
            }

            currentSchedule.forEach((slot) => {
                const row = document.createElement('div');
                row.className = 'admin-sched-row';

                const meta = document.createElement('div');
                meta.className = 'admin-sched-meta';
                meta.textContent = `${slot.day_short} ${slot.schedule_time} · ${slot.title} (${slot.location})`;

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'admin-sched-del';
                delBtn.setAttribute('aria-label', 'Remover treino');
                delBtn.textContent = '✕';
                delBtn.addEventListener('click', () => removeScheduleItem(slot.id));

                row.append(meta, delBtn);
                adminScheduleList.appendChild(row);
            });
        }
    }

    async function removeScheduleItem(slotId) {
        currentSchedule = currentSchedule.filter((s) => s.id !== slotId);
        if (selectedScheduleId === slotId) {
            selectedScheduleId = currentSchedule[0]?.id || null;
        }
        renderScheduleStrip();

        if (supabase && slotId) {
            try {
                const { error } = await supabase.from('group_schedule').delete().eq('id', slotId);
                if (error) throw error;
            } catch (err) {
                console.warn('Erro ao remover slot do calendário:', err);
                showToast('Erro ao remover treino do calendário.', 2800, 'error');
                return;
            }
        }
        showToast('Treino removido do calendário.', 2200, 'light');
    }

    if (addScheduleForm) {
        addScheduleForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const gCode = getActiveGroupCode();
            const dayShort = String(schedDaySelect?.value || 'TER').toUpperCase();
            const time = String(schedTimeInput?.value || '').trim();
            const title = String(schedTitleInput?.value || '').trim().toUpperCase();
            const location = String(schedLocInput?.value || '').trim();

            if (!time || !title || !location) {
                showToast('Preenche hora, título e local do treino.', 2800, 'error');
                return;
            }

            if (!supabase) {
                showToast('Sem ligação ao servidor.', 2800, 'error');
                return;
            }

            try {
                const { data, error } = await supabase
                    .from('group_schedule')
                    .insert([
                        {
                            group_code: gCode,
                            day_short: dayShort,
                            title,
                            schedule_time: time,
                            location,
                            sort_order: currentSchedule.length
                        }
                    ])
                    .select('id, group_code, day_short, title, schedule_time, location, sort_order')
                    .single();

                if (error) throw error;

                const newSlot = data;
                currentSchedule = [...currentSchedule, newSlot];
                selectedScheduleId = newSlot.id;
                renderTraining({ ...currentTraining, title, schedule_time: time, location });
                renderScheduleStrip();

                if (schedTimeInput) schedTimeInput.value = '';
                if (schedTitleInput) schedTitleInput.value = '';
                if (schedLocInput) schedLocInput.value = '';
                showToast(`Calendário atualizado: ${dayShort} ${time}`, 2500, 'volt');
            } catch (err) {
                console.error('Erro ao adicionar treino ao calendário:', err);
                showToast('Erro ao guardar treino no calendário.', 3000, 'error');
            }
        });
    }

    function renderStreaks(checkinsList) {
        if (!homeStreakRow) return;

        const countsMap = new Map();
        (checkinsList || []).forEach((row) => {
            const name = String(row.name || 'Atleta').trim() || 'Atleta';
            countsMap.set(name, (countsMap.get(name) || 0) + 1);
        });

        const ranked = [...countsMap.entries()]
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 3);

        homeStreakRow.innerHTML = '';

        if (ranked.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'home-streak-empty';
            empty.textContent = 'Ainda sem presenças registadas neste grupo.';
            homeStreakRow.appendChild(empty);
            return;
        }

        const podium = ranked.length === 3 ? [ranked[1], ranked[0], ranked[2]] : ranked;
        const leaderName = ranked[0]?.name;
        const torchHolder = currentTraining?.torch_holder_name || '';

        podium.forEach((athlete) => {
            const isLeader = athlete.name === leaderName;
            const hasTorch = Boolean(torchHolder && athlete.name === torchHolder);
            const item = document.createElement('div');
            item.className = `home-streak-item${isLeader ? ' active' : ''}${hasTorch ? ' has-torch' : ''}`;
            item.title = hasTorch ? `${athlete.name} · Destaque da semana` : athlete.name;

            const avatar = document.createElement('div');
            avatar.className = 'home-avatar';
            avatar.textContent = getInitials(athlete.name);

            const info = document.createElement('div');
            info.className = 'home-streak-info';

            const flame = document.createElement('span');
            flame.className = 'flame-icon';
            flame.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M13.5 2.5c.3 3.2-1.8 5.2-3.4 6.8-1.4 1.4-2.6 2.8-2.6 5.2 0 3 2.4 5.5 5.5 5.5s5.5-2.5 5.5-5.5c0-3.7-2.2-7.1-5-12zm-.5 15.5c-1.7 0-3-1.3-3-3 0-1.1.6-2 1.4-2.8.8-.8 1.6-1.7 1.9-3.1 1.3 2 2.7 3.9 2.7 5.9 0 1.7-1.3 3-3 3z"/></svg>`;

            const count = document.createElement('span');
            count.className = 'streak-count';
            count.textContent = String(athlete.count);

            const label = document.createElement('span');
            label.className = 'home-streak-name';
            label.textContent = athlete.name.split(' ')[0];

            info.append(flame, count);
            item.append(avatar, info, label);
            homeStreakRow.appendChild(item);
        });
    }

    async function addMonthlyKm(deltaKm) {
        const added = Number(deltaKm);
        if (!Number.isFinite(added) || added <= 0) return;

        const gCode = getActiveGroupCode();
        const nextKm = Number(((Number(currentTraining.monthly_km) || 0) + added).toFixed(1));
        const updated = { ...currentTraining, group_code: gCode, monthly_km: nextKm };

        renderTraining(updated);

        if (supabase && gCode && gCode !== 'NO_GROUP') {
            try {
                // Prefer secure RPC so any member can safely add GPS run KM without write access to training settings
                const { data: rpcKm, error: rpcError } = await supabase.rpc(
                    'increment_group_monthly_km',
                    { delta_km: added }
                );
                if (!rpcError && typeof rpcKm === 'number') {
                    renderTraining({ ...updated, monthly_km: rpcKm });
                    return;
                }
                if (rpcError) {
                    // Fallback for databases before migration 006
                    await supabase
                        .from('trainings')
                        .upsert(
                            {
                                group_code: gCode,
                                title: updated.title || 'TREINO DO GRUPO',
                                schedule_time: updated.schedule_time || '',
                                location: updated.location || '',
                                monthly_km: nextKm,
                                monthly_goal_km: updated.monthly_goal_km > 0 ? updated.monthly_goal_km : 100,
                                mission_text: updated.mission_text || null,
                                updated_at: new Date().toISOString()
                            },
                            { onConflict: 'group_code' }
                        );
                }
            } catch (err) {
                console.warn('Erro ao atualizar KM mensais no Supabase:', err);
            }
        }
    }

    async function load() {
        const myLoadSeq = ++loadSeq;
        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP' || !supabase) {
            renderTraining(EMPTY_TRAINING);
            currentSchedule = [];
            selectedScheduleId = null;
            renderScheduleStrip();
            renderStreaks([]);
            return;
        }

        // Instant SWR paint from local cache so Home shows real data in 0ms while revalidating
        const cacheKey = `trexo_home_cache_v1_${gCode}`;
        try {
            const cachedRaw = localStorage.getItem(cacheKey);
            if (cachedRaw) {
                const cached = JSON.parse(cachedRaw);
                if (cached?.training) renderTraining(cached.training);
                if (Array.isArray(cached?.schedule)) {
                    currentSchedule = cached.schedule;
                    if (!currentSchedule.some((s) => s.id === selectedScheduleId)) {
                        selectedScheduleId = currentSchedule[0]?.id || null;
                    }
                    renderScheduleStrip();
                }
                if (Array.isArray(cached?.checkins)) {
                    currentCheckins = cached.checkins;
                    renderStreaks(cached.checkins);
                }
            }
        } catch {
            // Ignore cache parse issues
        }

        let lastCheckins = [];
        // Fetch training, weekly schedule, and group check-ins in parallel (explicit columns only)
        const fetchTraining = async () => {
            const fullRes = await supabase
                .from('trainings')
                .select('group_code, title, schedule_time, location, location_lat, location_lng, monthly_km, monthly_goal_km, mission_text, torch_holder_name, torch_updated_at')
                .eq('group_code', gCode)
                .single();
            if (fullRes.error && /location_lat|location_lng|torch_/.test(String(fullRes.error.message || ''))) {
                const withTorch = await supabase
                    .from('trainings')
                    .select('group_code, title, schedule_time, location, monthly_km, monthly_goal_km, mission_text, torch_holder_name, torch_updated_at')
                    .eq('group_code', gCode)
                    .single();
                if (withTorch.error && String(withTorch.error.message || '').includes('torch_')) {
                    return supabase
                        .from('trainings')
                        .select('group_code, title, schedule_time, location, monthly_km, monthly_goal_km, mission_text')
                        .eq('group_code', gCode)
                        .single();
                }
                return withTorch;
            }
            return fullRes;
        };

        const [trainingRes, scheduleRes, checkinsRes] = await Promise.allSettled([
            withTimeout(fetchTraining(), REQUEST_TIMEOUT_MS, 'Timeout ao carregar treino.'),
            supabase
                .from('group_schedule')
                .select('id, group_code, day_short, title, schedule_time, location, sort_order')
                .eq('group_code', gCode)
                .order('sort_order', { ascending: true }),
            supabase.from('checkins').select('name, pace').eq('group_code', gCode)
        ]);

        if (myLoadSeq !== loadSeq || getActiveGroupCode() !== gCode) return;

        if (
            trainingRes.status === 'fulfilled' &&
            !trainingRes.value.error &&
            trainingRes.value.data
        ) {
            renderTraining(trainingRes.value.data);
        } else {
            renderTraining(EMPTY_TRAINING);
        }

        if (
            scheduleRes.status === 'fulfilled' &&
            !scheduleRes.value.error &&
            Array.isArray(scheduleRes.value.data)
        ) {
            currentSchedule = scheduleRes.value.data;
        } else {
            currentSchedule = [];
        }

        if (!currentSchedule.some((s) => s.id === selectedScheduleId)) {
            selectedScheduleId = currentSchedule[0]?.id || null;
        }
        renderScheduleStrip();

        if (
            checkinsRes.status === 'fulfilled' &&
            !checkinsRes.value.error &&
            Array.isArray(checkinsRes.value.data)
        ) {
            lastCheckins = checkinsRes.value.data;
            currentCheckins = lastCheckins;
            renderStreaks(lastCheckins);
        } else {
            currentCheckins = [];
            renderStreaks([]);
        }

        try {
            localStorage.setItem(
                cacheKey,
                JSON.stringify({
                    training: currentTraining,
                    schedule: currentSchedule,
                    checkins: lastCheckins
                })
            );
        } catch {
            // Ignore quota errors
        }
    }

    if (trainingForm) {
        trainingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const gCode = getActiveGroupCode();
            if (!gCode || gCode === 'NO_GROUP') {
                showToast('Define primeiro um código de grupo.', 2500, 'error');
                return;
            }

            const title = String(inputTitle?.value || '').trim().toUpperCase();
            const scheduleTime = String(inputTime?.value || '').trim();
            const location = String(inputLocation?.value || '').trim();
            const monthlyKm = Number(inputMonthlyKm?.value);
            const monthlyGoalKm = Number(inputGoalKm?.value);
            const missionText = String(inputMission?.value || '').trim();

            if (!title || !scheduleTime || !location) {
                showToast('Preenche título, hora e local do treino.', 3000, 'error');
                return;
            }
            if (Number.isNaN(monthlyKm) || monthlyKm < 0 || Number.isNaN(monthlyGoalKm) || monthlyGoalKm <= 0) {
                showToast('Indica valores válidos de KM.', 3000, 'error');
                return;
            }

            const payload = {
                group_code: gCode,
                title,
                schedule_time: scheduleTime,
                location,
                location_lat: Number.isFinite(pendingLocationLat) ? pendingLocationLat : null,
                location_lng: Number.isFinite(pendingLocationLng) ? pendingLocationLng : null,
                monthly_km: monthlyKm,
                monthly_goal_km: monthlyGoalKm,
                mission_text: missionText
            };

            if (saveTrainingBtn) {
                saveTrainingBtn.disabled = true;
                saveTrainingBtn.textContent = 'A GUARDAR...';
            }

            try {
                if (!supabase) throw new Error('Sem ligação ao servidor.');

                const user = getCurrentUser();
                let { error } = await withTimeout(
                    supabase.from('trainings').upsert(
                        {
                            ...payload,
                            updated_by: user?.id || null,
                            updated_at: new Date().toISOString()
                        },
                        { onConflict: 'group_code' }
                    ),
                    REQUEST_TIMEOUT_MS,
                    'Timeout ao guardar treino.'
                );

                if (error && /location_lat|location_lng/.test(String(error.message || ''))) {
                    const { location_lat: _lat, location_lng: _lng, ...compatPayload } = payload;
                    const retry = await withTimeout(
                        supabase.from('trainings').upsert(
                            {
                                ...compatPayload,
                                updated_by: user?.id || null,
                                updated_at: new Date().toISOString()
                            },
                            { onConflict: 'group_code' }
                        ),
                        REQUEST_TIMEOUT_MS,
                        'Timeout ao guardar treino.'
                    );
                    error = retry.error;
                }

                if (error) throw error;

                renderTraining(payload);
                showToast('Treino atualizado.', 2500, 'volt');
            } catch (err) {
                console.error('Erro ao guardar treino:', err);
                showToast('Não foi possível guardar o treino.', 3000, 'error');
            } finally {
                if (saveTrainingBtn) {
                    saveTrainingBtn.disabled = false;
                    saveTrainingBtn.textContent = 'Guardar Treino';
                }
            }
        });
    }

    async function passTorch(memberName) {
        const gCode = getActiveGroupCode();
        if (!supabase || !gCode || gCode === 'NO_GROUP' || !memberName) {
            return { ok: false, error: 'Grupo inválido.' };
        }
        const nowIso = new Date().toISOString();
        try {
            const user = getCurrentUser();
            const { error } = await withTimeout(
                supabase.from('trainings').upsert(
                    {
                        group_code: gCode,
                        title: currentTraining.title || 'TREINO DO GRUPO',
                        schedule_time: currentTraining.schedule_time || '',
                        location: currentTraining.location || '',
                        monthly_km: Number(currentTraining.monthly_km) || 0,
                        monthly_goal_km:
                            Number(currentTraining.monthly_goal_km) > 0
                                ? Number(currentTraining.monthly_goal_km)
                                : 100,
                        mission_text: currentTraining.mission_text || null,
                        torch_holder_name: memberName,
                        torch_updated_at: nowIso,
                        updated_by: user?.id || null,
                        updated_at: nowIso
                    },
                    { onConflict: 'group_code' }
                ),
                REQUEST_TIMEOUT_MS,
                'Timeout ao passar a Tocha.'
            );
            if (error) throw error;

            currentTraining = {
                ...currentTraining,
                torch_holder_name: memberName,
                torch_updated_at: nowIso
            };
            await load();
            return { ok: true };
        } catch (err) {
            console.error('Erro ao atualizar destaque do grupo:', err);
            return { ok: false, error: 'Não foi possível atualizar o destaque.' };
        }
    }

    return {
        load,
        renderStreaks,
        addMonthlyKm,
        passTorch,
        getCurrentTraining: () => currentTraining,
        getCurrentCheckins: () => currentCheckins,
        getCustomMission: () => currentTraining?.mission_text || ''
    };
}
