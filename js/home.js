// Dynamic Home, Weekly Training Calendar & Captain Editor Controller

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_TRAINING_PREFIX = 'treximo_training_';
const LOCAL_SCHEDULE_PREFIX = 'treximo_schedule_';

const DEFAULT_TRAINING = {
    title: 'TREINO DE TERÇA',
    schedule_time: '19:30',
    location: 'Parque Eduardo VII',
    monthly_km: 1240,
    monthly_goal_km: 1500,
    mission_text: ''
};

const DEFAULT_SCHEDULE = [
    {
        id: 'sch-ter',
        day_short: 'TER',
        title: 'TREINO DE TERÇA',
        schedule_time: '19:30',
        location: 'Parque Eduardo VII'
    },
    {
        id: 'sch-qui',
        day_short: 'QUI',
        title: 'SÉRIES DE QUINTA',
        schedule_time: '19:30',
        location: 'Estádio Universitário'
    },
    {
        id: 'sch-dom',
        day_short: 'DOM',
        title: 'LONGO DE DOMINGO',
        schedule_time: '09:00',
        location: 'Torre de Belém'
    }
];

function getInitials(name) {
    const parts = String(name || 'AT')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0) return 'AT';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function readLocalTraining(groupCode) {
    try {
        const raw = localStorage.getItem(`${LOCAL_TRAINING_PREFIX}${groupCode}`);
        return raw ? { ...DEFAULT_TRAINING, ...JSON.parse(raw) } : { ...DEFAULT_TRAINING };
    } catch {
        return { ...DEFAULT_TRAINING };
    }
}

function writeLocalTraining(groupCode, training) {
    try {
        localStorage.setItem(`${LOCAL_TRAINING_PREFIX}${groupCode}`, JSON.stringify(training));
    } catch {
        // Ignore
    }
}

function readLocalSchedule(groupCode) {
    try {
        const raw = localStorage.getItem(`${LOCAL_SCHEDULE_PREFIX}${groupCode}`);
        const parsed = raw ? JSON.parse(raw) : null;
        return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_SCHEDULE];
    } catch {
        return [...DEFAULT_SCHEDULE];
    }
}

function writeLocalSchedule(groupCode, schedule) {
    try {
        localStorage.setItem(`${LOCAL_SCHEDULE_PREFIX}${groupCode}`, JSON.stringify(schedule));
    } catch {
        // Ignore
    }
}

export function createHomeDataController({
    supabase,
    isDemoMode,
    getCurrentUser,
    getActiveGroupCode,
    getDemoCheckins
}) {
    const homeHeroTitle = document.getElementById('homeHeroTitle');
    const homeHeroSubtitle = document.getElementById('homeHeroSubtitle');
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

    let currentTraining = { ...DEFAULT_TRAINING };
    let currentSchedule = [...DEFAULT_SCHEDULE];
    let selectedScheduleId = currentSchedule[0]?.id || null;

    function renderTraining(training) {
        currentTraining = { ...DEFAULT_TRAINING, ...(training || {}) };
        const km = Number(currentTraining.monthly_km) || 0;
        const goal = Math.max(1, Number(currentTraining.monthly_goal_km) || 1500);
        const pct = Math.min(100, Math.round((km / goal) * 100));

        if (homeHeroTitle) homeHeroTitle.textContent = currentTraining.title;
        if (homeHeroSubtitle) {
            homeHeroSubtitle.textContent = `${currentTraining.schedule_time} · ${currentTraining.location}`;
        }
        if (homeMonthlyKm) {
            homeMonthlyKm.textContent = `${km.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} KM`;
        }
        if (homeMonthlyGoal) {
            homeMonthlyGoal.textContent = `META ${goal.toLocaleString('pt-PT')} KM (${pct}%)`;
        }
        if (homeProgressFill) {
            homeProgressFill.style.width = `${pct}%`;
        }
        if (adminCardTitle) {
            adminCardTitle.textContent = currentTraining.title;
        }

        if (inputTitle) inputTitle.value = currentTraining.title;
        if (inputTime) inputTime.value = currentTraining.schedule_time;
        if (inputLocation) inputLocation.value = currentTraining.location;
        if (inputMonthlyKm) inputMonthlyKm.value = String(km);
        if (inputGoalKm) inputGoalKm.value = String(goal);
        if (inputMission) inputMission.value = currentTraining.mission_text || '';
    }

    function renderScheduleStrip() {
        if (homeScheduleStrip) {
            homeScheduleStrip.innerHTML = '';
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
        if (currentSchedule.length <= 1) {
            showToast('Mantém pelo menos 1 treino no calendário.', 2500, 'error');
            return;
        }
        const gCode = getActiveGroupCode();
        currentSchedule = currentSchedule.filter((s) => s.id !== slotId);
        if (selectedScheduleId === slotId) {
            selectedScheduleId = currentSchedule[0]?.id || null;
        }
        writeLocalSchedule(gCode, currentSchedule);
        renderScheduleStrip();

        if (!isDemoMode() && supabase && !String(slotId).startsWith('sch-')) {
            try {
                await supabase.from('group_schedule').delete().eq('id', slotId);
            } catch (err) {
                console.warn('Erro ao remover slot do calendário:', err);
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

            const newSlot = {
                id: `sch-${Date.now()}`,
                group_code: gCode,
                day_short: dayShort,
                title,
                schedule_time: time,
                location,
                sort_order: currentSchedule.length
            };

            if (!isDemoMode() && supabase) {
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
                        .select('*')
                        .single();

                    if (!error && data) newSlot.id = data.id;
                } catch (err) {
                    console.warn('Calendário guardado localmente:', err);
                }
            }

            currentSchedule = [...currentSchedule, newSlot];
            selectedScheduleId = newSlot.id;
            writeLocalSchedule(gCode, currentSchedule);
            renderTraining({ ...currentTraining, title, schedule_time: time, location });
            renderScheduleStrip();

            if (schedTitleInput) schedTitleInput.value = '';
            if (schedLocInput) schedLocInput.value = '';
            showToast(`Adicionado ao calendário: ${dayShort} ${time}`, 2500, 'volt');
        });
    }

    function renderStreaks(checkinsList) {
        if (!homeStreakRow) return;

        const countsMap = new Map();
        (checkinsList || []).forEach((row) => {
            const name = String(row.name || 'Atleta').trim() || 'Atleta';
            countsMap.set(name, (countsMap.get(name) || 0) + 1);
        });

        let ranked = [...countsMap.entries()]
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 3);

        if (ranked.length === 0) {
            ranked = [
                { name: 'Ana Silva', count: 10 },
                { name: 'João M.', count: 12 },
                { name: 'Rui Costa', count: 8 }
            ];
        }

        const podium = ranked.length === 3 ? [ranked[1], ranked[0], ranked[2]] : ranked;
        const leaderName = ranked[0]?.name;

        homeStreakRow.innerHTML = '';
        podium.forEach((athlete) => {
            const isLeader = athlete.name === leaderName;
            const item = document.createElement('div');
            item.className = `home-streak-item${isLeader ? ' active' : ''}`;
            item.title = athlete.name;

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

        writeLocalTraining(gCode, updated);
        renderTraining(updated);

        if (!isDemoMode() && supabase) {
            try {
                await supabase
                    .from('trainings')
                    .upsert(
                        {
                            group_code: gCode,
                            title: updated.title,
                            schedule_time: updated.schedule_time,
                            location: updated.location,
                            monthly_km: nextKm,
                            monthly_goal_km: updated.monthly_goal_km,
                            mission_text: updated.mission_text || null,
                            updated_at: new Date().toISOString()
                        },
                        { onConflict: 'group_code' }
                    );
            } catch (err) {
                console.warn('KM atualizados localmente:', err);
            }
        }
    }

    async function load() {
        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP') {
            renderTraining(DEFAULT_TRAINING);
            currentSchedule = [...DEFAULT_SCHEDULE];
            selectedScheduleId = currentSchedule[0]?.id || null;
            renderScheduleStrip();
            renderStreaks([]);
            return;
        }

        if (isDemoMode()) {
            renderTraining(readLocalTraining(gCode));
            currentSchedule = readLocalSchedule(gCode);
            if (!currentSchedule.some((s) => s.id === selectedScheduleId)) {
                selectedScheduleId = currentSchedule[0]?.id || null;
            }
            renderScheduleStrip();
            renderStreaks(getDemoCheckins(gCode));
            return;
        }

        // Fetch training, weekly schedule, and group check-ins in parallel (eliminates 3x waterfall)
        const [trainingRes, scheduleRes, checkinsRes] = await Promise.allSettled([
            withTimeout(
                supabase.from('trainings').select('*').eq('group_code', gCode).single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar treino.'
            ),
            supabase
                .from('group_schedule')
                .select('*')
                .eq('group_code', gCode)
                .order('sort_order', { ascending: true }),
            supabase.from('checkins').select('name').eq('group_code', gCode)
        ]);

        if (
            trainingRes.status === 'fulfilled' &&
            !trainingRes.value.error &&
            trainingRes.value.data
        ) {
            writeLocalTraining(gCode, trainingRes.value.data);
            renderTraining(trainingRes.value.data);
        } else {
            renderTraining(readLocalTraining(gCode));
        }

        if (
            scheduleRes.status === 'fulfilled' &&
            !scheduleRes.value.error &&
            Array.isArray(scheduleRes.value.data) &&
            scheduleRes.value.data.length > 0
        ) {
            currentSchedule = scheduleRes.value.data;
            writeLocalSchedule(gCode, scheduleRes.value.data);
        } else {
            currentSchedule = readLocalSchedule(gCode);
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
            renderStreaks(checkinsRes.value.data);
        } else {
            renderStreaks([]);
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
                monthly_km: monthlyKm,
                monthly_goal_km: monthlyGoalKm,
                mission_text: missionText
            };

            if (saveTrainingBtn) {
                saveTrainingBtn.disabled = true;
                saveTrainingBtn.textContent = 'A GUARDAR...';
            }

            try {
                writeLocalTraining(gCode, payload);
                renderTraining(payload);

                if (!isDemoMode() && supabase) {
                    const user = getCurrentUser();
                    const { error } = await withTimeout(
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

                    if (error) {
                        console.warn('Treino guardado localmente:', error.message);
                        showToast('Treino atualizado localmente.', 3000, 'light');
                        return;
                    }
                }

                showToast('Treino do grupo atualizado!', 2500, 'volt');
            } catch (err) {
                console.error('Erro ao guardar treino:', err);
                showToast('Treino guardado localmente.', 3000, 'light');
            } finally {
                if (saveTrainingBtn) {
                    saveTrainingBtn.disabled = false;
                    saveTrainingBtn.textContent = 'Guardar Treino';
                }
            }
        });
    }

    return {
        load,
        renderStreaks,
        addMonthlyKm,
        getCurrentTraining: () => currentTraining,
        getCustomMission: () => currentTraining?.mission_text || ''
    };
}
