// Athlete Profile Hub: Vector Avatars, Personal Records, Splits Calculator, 7-Day Chart, Run History, Theme & .ics Export

import { formatPaceFromSeconds } from './supabase.js';
import { formatDuration, getRunHistory, renderRouteSvg } from './run.js';
import { showToast } from './ui.js';

const AVATAR_STORAGE_KEY = 'treximo_avatar_config';
const PRS_STORAGE_KEY = 'treximo_personal_records';
const THEME_STORAGE_KEY = 'treximo_theme';

export const AVATAR_ICONS = {
    runner: `<svg viewBox="0 0 24 24" width="60%" height="60%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="15" cy="4" r="2"/><path d="M10 17l-2 4m6-4l3 4m-5-10l2 3 4 1m-9 1l3-5 3 1"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    flame: `<svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.3 3.2-1.8 5.2-3.4 6.8C7.2 10.2 6 11.6 6 14a6 6 0 0 0 12 0c0-3.7-2.2-7.1-6-12z"/></svg>`,
    mountain: `<svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 20l6-11 4 6 3-4 5 9H3z"/></svg>`,
    crown: `<svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18h18l-2-10-4.5 4L12 5l-2.5 7L5 8l-2 10z"/></svg>`,
    compass: `<svg viewBox="0 0 24 24" width="58%" height="58%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`
};

export const AVATAR_COLORS = [
    '#CAFF33', // Volt
    '#38BDF8', // Electric Blue
    '#FF5A5F', // Coral
    '#F5F5F7', // Stealth White
    '#A78BFA', // Violet
    '#FACC15'  // Gold
];

const DEFAULT_AVATAR = { icon: 'runner', color: '#CAFF33' };
const DEFAULT_PRS = { pr5k: '23:45', pr10k: '49:20', pr21k: '1:51:10', pr42k: '--:--:--' };

export function getSavedAvatarConfig(profile) {
    if (profile?.avatar_config?.icon) return { ...DEFAULT_AVATAR, ...profile.avatar_config };
    try {
        const raw = localStorage.getItem(AVATAR_STORAGE_KEY);
        return raw ? { ...DEFAULT_AVATAR, ...JSON.parse(raw) } : { ...DEFAULT_AVATAR };
    } catch {
        return { ...DEFAULT_AVATAR };
    }
}

export function renderAvatarInto(el, config) {
    if (!el) return;
    const cfg = { ...DEFAULT_AVATAR, ...(config || {}) };
    const svg = AVATAR_ICONS[cfg.icon] || AVATAR_ICONS.runner;
    el.innerHTML = svg;
    el.style.color = cfg.color;
    el.style.borderColor = cfg.color;
}

export function initTheme() {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
    applyTheme(saved);
    return saved;
}

export function applyTheme(theme) {
    const mode = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', mode);
    localStorage.setItem(THEME_STORAGE_KEY, mode);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', mode === 'light' ? '#FFFFFF' : '#0A0A0A');
}

function getSavedPRs(profile) {
    if (profile?.personal_records && Object.keys(profile.personal_records).length > 0) {
        return { ...DEFAULT_PRS, ...profile.personal_records };
    }
    try {
        const raw = localStorage.getItem(PRS_STORAGE_KEY);
        return raw ? { ...DEFAULT_PRS, ...JSON.parse(raw) } : { ...DEFAULT_PRS };
    } catch {
        return { ...DEFAULT_PRS };
    }
}

function formatSplitTime(totalSeconds) {
    const sec = Math.round(totalSeconds);
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    if (hrs > 0) {
        return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Generates and downloads an RFC 5545 .ics calendar invite (Apple Calendar / Google Calendar / Outlook)
 * with a 30-minute reminder alarm.
 */
export function exportTrainingToIcs({ title, schedule_time, location, groupCode }) {
    const now = new Date();
    const [hourStr, minStr] = String(schedule_time || '19:30').split(':');
    const targetHour = parseInt(hourStr, 10) || 19;
    const targetMin = parseInt(minStr, 10) || 30;

    // Schedule for next occurrence (today if still ahead, otherwise tomorrow)
    const start = new Date(now);
    start.setHours(targetHour, targetMin, 0, 0);
    if (start.getTime() <= now.getTime()) {
        start.setDate(start.getDate() + 1);
    }
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    const toIcsDate = (d) =>
        d
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\.\d{3}Z$/, 'Z');

    const safeTitle = String(title || 'TREINO TRÉXIMO').replace(/[\r\n,;]/g, ' ');
    const safeLocation = String(location || 'Lisboa').replace(/[\r\n,;]/g, ' ');

    const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//treximo//Run Club//PT',
        'BEGIN:VEVENT',
        `UID:treximo-${Date.now()}@treximo.app`,
        `DTSTAMP:${toIcsDate(now)}`,
        `DTSTART:${toIcsDate(start)}`,
        `DTEND:${toIcsDate(end)}`,
        `SUMMARY:${safeTitle} (${groupCode || 'tréximo'})`,
        `LOCATION:${safeLocation}`,
        'DESCRIPTION:Treino de grupo organizado no tréximo. Faz check-in do teu ritmo na app!',
        'BEGIN:VALARM',
        'TRIGGER:-PT30M',
        'ACTION:DISPLAY',
        'DESCRIPTION:Treino tréximo começa em 30 minutos!',
        'END:VALARM',
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `treximo-${(groupCode || 'treino').toLowerCase()}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Treino guardado para o teu Calendário!', 2800, 'volt');
}

export function createProfileHubController({
    supabase,
    isDemoMode,
    getCurrentUser,
    getCurrentProfile,
    getActiveGroupCode,
    getActiveUserName,
    onBack,
    onEditDetails,
    onOpenRunStory,
    onAvatarChanged
}) {
    const backBtn = document.getElementById('profileHubBackBtn');
    const editDetailsBtn = document.getElementById('profileEditDetailsBtn');
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    const heroAvatarEl = document.getElementById('profileHubAvatar');
    const nameEl = document.getElementById('profileHubName');
    const metaEl = document.getElementById('profileHubMeta');
    const avatarIconsRow = document.getElementById('avatarIconsPicker');
    const avatarColorsRow = document.getElementById('avatarColorsPicker');

    // Personal Records form
    const prForm = document.getElementById('profilePrForm');
    const pr5kInput = document.getElementById('pr5kInput');
    const pr10kInput = document.getElementById('pr10kInput');
    const pr21kInput = document.getElementById('pr21kInput');
    const pr42kInput = document.getElementById('pr42kInput');

    // Splits Calculator
    const splitPaceRange = document.getElementById('splitPaceRange');
    const splitPaceValueEl = document.getElementById('splitPaceValue');
    const split5kEl = document.getElementById('split5k');
    const split10kEl = document.getElementById('split10k');
    const split21kEl = document.getElementById('split21k');
    const split42kEl = document.getElementById('split42k');

    // 7-Day Chart & Run History
    const weeklyChartEl = document.getElementById('profileWeeklyChart');
    const runHistoryListEl = document.getElementById('profileRunHistoryList');

    let avatarConfig = getSavedAvatarConfig(null);

    if (backBtn) backBtn.addEventListener('click', onBack);
    if (editDetailsBtn) editDetailsBtn.addEventListener('click', onEditDetails);

    function syncThemeBtn() {
        if (!themeToggleBtn) return;
        const isLight = document.documentElement.getAttribute('data-theme') === 'light';
        themeToggleBtn.textContent = isLight ? 'Modo Escuro' : 'Modo Claro';
    }

    if (themeToggleBtn) {
        syncThemeBtn();
        themeToggleBtn.addEventListener('click', () => {
            const isLight = document.documentElement.getAttribute('data-theme') === 'light';
            applyTheme(isLight ? 'dark' : 'light');
            syncThemeBtn();
            showToast(isLight ? 'Tema Stealth Dark ativo.' : 'Tema NRC Light ativo.', 2000, 'light');
        });
    }

    async function persistAvatar(nextConfig) {
        avatarConfig = { ...avatarConfig, ...nextConfig };
        localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(avatarConfig));
        renderAvatarInto(heroAvatarEl, avatarConfig);
        if (typeof onAvatarChanged === 'function') onAvatarChanged(avatarConfig);
        renderAvatarPickers();

        if (!isDemoMode() && supabase) {
            const user = getCurrentUser();
            if (user) {
                try {
                    await supabase
                        .from('profiles')
                        .update({ avatar_config: avatarConfig })
                        .eq('id', user.id);
                } catch {
                    // Saved locally even before migration 004
                }
            }
        }
    }

    function renderAvatarPickers() {
        if (avatarIconsRow) {
            avatarIconsRow.innerHTML = '';
            Object.entries(AVATAR_ICONS).forEach(([key, svg]) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `avatar-pick-btn${avatarConfig.icon === key ? ' is-active' : ''}`;
                btn.setAttribute('aria-label', `Avatar ${key}`);
                btn.innerHTML = svg;
                btn.addEventListener('click', () => persistAvatar({ icon: key }));
                avatarIconsRow.appendChild(btn);
            });
        }

        if (avatarColorsRow) {
            avatarColorsRow.innerHTML = '';
            AVATAR_COLORS.forEach((hex) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `color-dot-btn${avatarConfig.color === hex ? ' is-active' : ''}`;
                btn.style.backgroundColor = hex;
                btn.setAttribute('aria-label', `Cor ${hex}`);
                btn.addEventListener('click', () => persistAvatar({ color: hex }));
                avatarColorsRow.appendChild(btn);
            });
        }
    }

    function updateSplits(paceSeconds) {
        const sec = Math.max(180, Math.min(540, Number(paceSeconds) || 315));
        if (splitPaceValueEl) splitPaceValueEl.textContent = `${formatPaceFromSeconds(sec)} /km`;
        if (split5kEl) split5kEl.textContent = formatSplitTime(sec * 5);
        if (split10kEl) split10kEl.textContent = formatSplitTime(sec * 10);
        if (split21kEl) split21kEl.textContent = formatSplitTime(sec * 21.0975);
        if (split42kEl) split42kEl.textContent = formatSplitTime(sec * 42.195);
    }

    if (splitPaceRange) {
        splitPaceRange.addEventListener('input', () => updateSplits(Number(splitPaceRange.value)));
    }

    if (prForm) {
        prForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const prs = {
                pr5k: String(pr5kInput?.value || '').trim() || '--:--',
                pr10k: String(pr10kInput?.value || '').trim() || '--:--',
                pr21k: String(pr21kInput?.value || '').trim() || '--:--:--',
                pr42k: String(pr42kInput?.value || '').trim() || '--:--:--'
            };

            localStorage.setItem(PRS_STORAGE_KEY, JSON.stringify(prs));

            if (!isDemoMode() && supabase) {
                const user = getCurrentUser();
                if (user) {
                    try {
                        await supabase
                            .from('profiles')
                            .update({ personal_records: prs })
                            .eq('id', user.id);
                    } catch {
                        // Saved locally
                    }
                }
            }
            showToast('Personal Records guardados!', 2400, 'volt');
        });
    }

    function renderWeeklyChart(runs) {
        if (!weeklyChartEl) return;
        const dayLabels = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
        const buckets = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        for (let offset = 6; offset >= 0; offset--) {
            const d = new Date(today);
            d.setDate(today.getDate() - offset);
            const key = d.toISOString().slice(0, 10);
            buckets.push({ key, label: dayLabels[d.getDay()], km: 0, isToday: offset === 0 });
        }

        (runs || []).forEach((r) => {
            const k = new Date(r.createdAt).toISOString().slice(0, 10);
            const match = buckets.find((b) => b.key === k);
            if (match) match.km += Number(r.distanceKm) || 0;
        });

        const maxKm = Math.max(5, ...buckets.map((b) => b.km));

        weeklyChartEl.innerHTML = '';
        buckets.forEach((b) => {
            const col = document.createElement('div');
            col.className = `week-bar-col${b.isToday ? ' is-today' : ''}`;

            const val = document.createElement('span');
            val.className = 'week-bar-val';
            val.textContent = b.km > 0 ? b.km.toFixed(1) : '';

            const track = document.createElement('div');
            track.className = 'week-bar-track';

            const fill = document.createElement('div');
            fill.className = 'week-bar-fill';
            fill.style.height = b.km > 0 ? `${Math.max(12, Math.round((b.km / maxKm) * 100))}%` : '4%';

            track.appendChild(fill);

            const day = document.createElement('span');
            day.className = 'week-bar-day';
            day.textContent = b.label;

            col.append(val, track, day);
            weeklyChartEl.appendChild(col);
        });
    }

    function renderRunHistory(runs) {
        if (!runHistoryListEl) return;
        runHistoryListEl.innerHTML = '';

        if (!runs || runs.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'leaderboard-empty';
            empty.textContent = 'Ainda sem corridas gravadas. Inicia a primeira no Home!';
            runHistoryListEl.appendChild(empty);
            return;
        }

        runs.slice(0, 10).forEach((run) => {
            const card = document.createElement('div');
            card.className = 'run-history-card';

            const miniSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            miniSvg.setAttribute('viewBox', '0 0 80 56');
            miniSvg.setAttribute('class', 'run-history-route');
            renderRouteSvg(miniSvg, run.routePoints || [], { strokeWidth: 2.6, showDots: false });

            const info = document.createElement('div');
            info.className = 'run-history-info';

            const dateStr = new Date(run.createdAt).toLocaleDateString('pt-PT', {
                day: '2-digit',
                month: 'short'
            });

            const headline = document.createElement('div');
            headline.className = 'run-history-km';
            headline.textContent = `${Number(run.distanceKm || 0).toFixed(2)} KM`;

            const sub = document.createElement('div');
            sub.className = 'run-history-sub';
            sub.textContent = `${dateStr} · ${formatDuration(run.durationSec)} · ${run.paceLabel || '05:15/KM'}`;

            info.append(headline, sub);

            const storyBtn = document.createElement('button');
            storyBtn.type = 'button';
            storyBtn.className = 'run-history-story-btn';
            storyBtn.textContent = 'Story';
            storyBtn.addEventListener('click', () => {
                onOpenRunStory({
                    distanceKm: run.distanceKm,
                    paceLabel: run.paceLabel,
                    routePoints: run.routePoints || []
                });
            });

            card.append(miniSvg, info, storyBtn);
            runHistoryListEl.appendChild(card);
        });
    }

    function load() {
        const profile = getCurrentProfile();
        const uName = getActiveUserName();
        const gCode = getActiveGroupCode();

        avatarConfig = getSavedAvatarConfig(profile);
        renderAvatarInto(heroAvatarEl, avatarConfig);
        renderAvatarPickers();

        if (nameEl) nameEl.textContent = uName;
        if (metaEl) {
            const level = profile?.athlete_level || 'Atleta';
            const pace = formatPaceFromSeconds(profile?.pace_avg) || '05:15';
            metaEl.textContent = `${level} · Grupo ${gCode} · Pace ${pace}/km`;
        }

        const prs = getSavedPRs(profile);
        if (pr5kInput) pr5kInput.value = prs.pr5k || '';
        if (pr10kInput) pr10kInput.value = prs.pr10k || '';
        if (pr21kInput) pr21kInput.value = prs.pr21k || '';
        if (pr42kInput) pr42kInput.value = prs.pr42k || '';

        const initialPace = Math.max(210, Math.min(480, Number(profile?.pace_avg) || 315));
        if (splitPaceRange) splitPaceRange.value = String(initialPace);
        updateSplits(initialPace);

        const runs = getRunHistory();
        renderWeeklyChart(runs);
        renderRunHistory(runs);
        syncThemeBtn();
    }

    return { load };
}
