// Group Leaderboard & Unlockable Athletic Badges Controller

import { isGroupAdminRole } from './groups.js';
import { getCompletedRunsCount } from './run.js';

const PHOTO_COUNT_KEY = 'treximo_photos_taken_count';

export function incrementPhotosTakenCount() {
    const current = parseInt(localStorage.getItem(PHOTO_COUNT_KEY) || '0', 10) || 0;
    localStorage.setItem(PHOTO_COUNT_KEY, String(current + 1));
}

function getPhotosTakenCount() {
    return parseInt(localStorage.getItem(PHOTO_COUNT_KEY) || '0', 10) || 0;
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

const BADGE_ICONS = {
    checkin: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    rabbit: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    camera: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
    runner: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>`,
    captain: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    torch: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.3 3.2-1.8 5.2-3.4 6.8C7.2 10.2 6 11.6 6 14a6 6 0 0 0 12 0c0-3.7-2.2-7.1-6-12z"/></svg>`
};

export function createLeaderboardController({
    supabase,
    getActiveGroupCode,
    getActiveUserName,
    getCurrentProfile,
    getEffectiveRole,
    getCurrentTraining,
    onBack
}) {
    const backBtn = document.getElementById('leaderboardBackBtn');
    const groupLabelEl = document.getElementById('leaderboardGroupLabel');
    const badgesGridEl = document.getElementById('leaderboardBadgesGrid');
    const rankingListEl = document.getElementById('leaderboardList');

    if (backBtn) {
        backBtn.addEventListener('click', onBack);
    }

    function renderBadges(checkins) {
        if (!badgesGridEl) return;
        const profile = getCurrentProfile();
        const training = typeof getCurrentTraining === 'function' ? getCurrentTraining() : null;
        const uName = getActiveUserName();
        const userCheckins = (checkins || []).filter((c) => c.name === uName);

        const isCoelho =
            (profile?.pace_avg && profile.pace_avg <= 285) ||
            userCheckins.some((c) => String(c.pace || '').includes('Coelho'));

        const badges = [
            {
                id: 'checkin',
                title: 'Presença',
                desc: '1º check-in',
                unlocked: userCheckins.length > 0
            },
            {
                id: 'rabbit',
                title: 'Coelho',
                desc: 'Pace < 4:45',
                unlocked: isCoelho
            },
            {
                id: 'camera',
                title: 'Fotógrafo',
                desc: 'Foto de grupo',
                unlocked: getPhotosTakenCount() > 0
            },
            {
                id: 'runner',
                title: 'Corredor',
                desc: 'Corrida GPS',
                unlocked: getCompletedRunsCount() > 0
            },
            {
                id: 'captain',
                title: 'Gestor',
                desc: 'Criador ou admin',
                unlocked: isGroupAdminRole(
                    typeof getEffectiveRole === 'function' ? getEffectiveRole() : profile?.role
                )
            },
            {
                id: 'torch',
                title: 'Destaque',
                desc: 'Atleta da semana',
                unlocked: Boolean(training?.torch_holder_name && training.torch_holder_name === uName)
            }
        ];

        badgesGridEl.innerHTML = '';
        badges.forEach((b) => {
            const card = document.createElement('div');
            card.className = `badge-card${b.unlocked ? ' unlocked' : ''}`;
            card.innerHTML = `
                <div class="badge-icon">${BADGE_ICONS[b.id]}</div>
                <div class="badge-title"></div>
                <div class="badge-desc"></div>
            `;
            card.querySelector('.badge-title').textContent = b.title;
            card.querySelector('.badge-desc').textContent = b.desc;
            badgesGridEl.appendChild(card);
        });
    }

    function renderRanking(checkins) {
        if (!rankingListEl) return;
        const uName = getActiveUserName();

        const map = new Map();
        (checkins || []).forEach((row) => {
            const name = String(row.name || 'Atleta').trim() || 'Atleta';
            const prev = map.get(name) || { name, count: 0, lastPace: row.pace || 'Médio' };
            prev.count += 1;
            if (row.pace) prev.lastPace = row.pace;
            map.set(name, prev);
        });

        const ranked = [...map.values()].sort((a, b) => b.count - a.count);

        rankingListEl.innerHTML = '';
        if (ranked.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'leaderboard-empty';
            empty.textContent = 'Ainda sem check-ins registados neste grupo.';
            rankingListEl.appendChild(empty);
            return;
        }

        ranked.forEach((athlete, idx) => {
            const row = document.createElement('div');
            const isSelf = athlete.name === uName;
            row.className = `rank-row${idx === 0 ? ' is-first' : ''}${isSelf ? ' is-self' : ''}`;

            const pos = document.createElement('div');
            pos.className = 'rank-pos';
            pos.textContent = `#${idx + 1}`;

            const avatar = document.createElement('div');
            avatar.className = 'rank-avatar';
            avatar.textContent = getInitials(athlete.name);

            const info = document.createElement('div');
            info.className = 'rank-info';

            const nameEl = document.createElement('div');
            nameEl.className = 'rank-name';
            nameEl.textContent = isSelf ? `${athlete.name} (Tu)` : athlete.name;

            const paceEl = document.createElement('div');
            paceEl.className = 'rank-pace';
            paceEl.textContent = String(athlete.lastPace || '').split('(')[0].trim() || 'Médio';

            info.append(nameEl, paceEl);

            const score = document.createElement('div');
            score.className = 'rank-score';
            score.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M13.5 2.5c.3 3.2-1.8 5.2-3.4 6.8-1.4 1.4-2.6 2.8-2.6 5.2 0 3 2.4 5.5 5.5 5.5s5.5-2.5 5.5-5.5c0-3.7-2.2-7.1-5-12z"/></svg><span></span>`;
            score.querySelector('span').textContent = String(athlete.count);

            row.append(pos, avatar, info, score);
            rankingListEl.appendChild(row);
        });
    }

    async function load() {
        const gCode = getActiveGroupCode();
        if (groupLabelEl) groupLabelEl.textContent = `GRUPO ${gCode}`;

        let rows = [];
        if (supabase) {
            try {
                const { data, error } = await supabase
                    .from('checkins')
                    .select('name, pace')
                    .eq('group_code', gCode);
                if (!error && Array.isArray(data)) rows = data;
            } catch (err) {
                console.error('Erro ao carregar ranking:', err);
            }
        }

        renderBadges(rows);
        renderRanking(rows);
    }

    return { load };
}
