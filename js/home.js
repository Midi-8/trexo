// Dynamic Home & Captain Training Editor Controller

import { REQUEST_TIMEOUT_MS, withTimeout } from './supabase.js';
import { showToast } from './ui.js';

const LOCAL_TRAINING_PREFIX = 'treximo_training_';

const DEFAULT_TRAINING = {
    title: 'TREINO DE TERÇA',
    schedule_time: '19:30',
    location: 'Parque Eduardo VII',
    monthly_km: 1240,
    monthly_goal_km: 1500
};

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
        // Ignore storage quota issues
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

    // Admin overview & training editor inputs
    const adminCardTitle = document.getElementById('adminCardTitle');
    const trainingForm = document.getElementById('adminTrainingForm');
    const inputTitle = document.getElementById('trainingTitleInput');
    const inputTime = document.getElementById('trainingTimeInput');
    const inputLocation = document.getElementById('trainingLocationInput');
    const inputMonthlyKm = document.getElementById('trainingMonthlyKmInput');
    const inputGoalKm = document.getElementById('trainingGoalKmInput');
    const saveTrainingBtn = document.getElementById('saveTrainingBtn');

    let currentTraining = { ...DEFAULT_TRAINING };

    function renderTraining(training) {
        currentTraining = { ...DEFAULT_TRAINING, ...(training || {}) };
        const km = Number(currentTraining.monthly_km) || 0;
        const goal = Math.max(1, Number(currentTraining.monthly_goal_km) || 1500);
        const pct = Math.min(100, Math.round((km / goal) * 100));

        if (homeHeroTitle) homeHeroTitle.textContent = currentTraining.title;
        if (homeHeroSubtitle) {
            homeHeroSubtitle.textContent = `${currentTraining.schedule_time} • ${currentTraining.location}`;
        }
        if (homeMonthlyKm) {
            homeMonthlyKm.textContent = `${km.toLocaleString('pt-PT')} KM`;
        }
        if (homeMonthlyGoal) {
            homeMonthlyGoal.textContent = `META: ${goal.toLocaleString('pt-PT')} KM (${pct}%)`;
        }
        if (homeProgressFill) {
            homeProgressFill.style.width = `${pct}%`;
        }
        if (adminCardTitle) {
            adminCardTitle.textContent = currentTraining.title;
        }

        // Sync Captain editor form fields
        if (inputTitle) inputTitle.value = currentTraining.title;
        if (inputTime) inputTime.value = currentTraining.schedule_time;
        if (inputLocation) inputLocation.value = currentTraining.location;
        if (inputMonthlyKm) inputMonthlyKm.value = String(km);
        if (inputGoalKm) inputGoalKm.value = String(goal);
    }

    function renderStreaks(checkinsList) {
        if (!homeStreakRow) return;

        // Aggregate check-ins by athlete name to rank top 3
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

        // Put #1 leader in the center podium slot when we have 3 athletes
        const podium =
            ranked.length === 3 ? [ranked[1], ranked[0], ranked[2]] : ranked;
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

    async function load() {
        const gCode = getActiveGroupCode();
        if (!gCode || gCode === 'NO_GROUP') {
            renderTraining(DEFAULT_TRAINING);
            renderStreaks([]);
            return;
        }

        if (isDemoMode()) {
            renderTraining(readLocalTraining(gCode));
            renderStreaks(getDemoCheckins(gCode));
            return;
        }

        // Load training from Supabase (fallback gracefully if table doesn't exist yet)
        try {
            const { data, error } = await withTimeout(
                supabase.from('trainings').select('*').eq('group_code', gCode).single(),
                REQUEST_TIMEOUT_MS,
                'Timeout ao carregar treino.'
            );

            if (!error && data) {
                writeLocalTraining(gCode, data);
                renderTraining(data);
            } else {
                renderTraining(readLocalTraining(gCode));
            }
        } catch {
            renderTraining(readLocalTraining(gCode));
        }

        // Load real streaks from checkins
        try {
            const { data, error } = await supabase
                .from('checkins')
                .select('name')
                .eq('group_code', gCode);

            if (!error && Array.isArray(data)) {
                renderStreaks(data);
            }
        } catch {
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
                monthly_goal_km: monthlyGoalKm
            };

            if (saveTrainingBtn) {
                saveTrainingBtn.disabled = true;
                saveTrainingBtn.textContent = 'A GUARDAR...';
            }

            try {
                writeLocalTraining(gCode, payload);
                renderTraining(payload);

                if (!isDemoMode()) {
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
                        console.warn('Tabela trainings indisponível (guardado localmente):', error.message);
                        showToast('Treino atualizado localmente (corre a migração SQL 002 para sincronizar).', 4000, 'light');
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
                    saveTrainingBtn.textContent = 'GUARDAR TREINO';
                }
            }
        });
    }

    return {
        load,
        renderStreaks,
        getCurrentTraining: () => currentTraining
    };
}
