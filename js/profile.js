// Athlete Profile Hub: Vector Avatars, Personal Records, Splits Calculator, Shoes, 7-Day Chart, Run History & GPX/ICS Export

import { formatPaceFromSeconds } from './supabase.js';
import { getRoleLabel } from './groups.js';
import { exportRunToGpx, formatDuration, getRunHistory, renderRouteSvg } from './run.js';
import { showToast } from './ui.js';

const AVATAR_STORAGE_KEY = 'trexo_avatar_config';
const PRS_STORAGE_KEY = 'trexo_personal_records';
const SHOES_STORAGE_KEY = 'trexo_shoes_v1';
const THEME_STORAGE_KEY = 'trexo_theme_v2';

export const AVATAR_ICONS = {
    initials: 'INICIAIS',
    runner: `<svg viewBox="0 0 24 24" width="52%" height="52%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="15" cy="4" r="2"/><path d="M10 17l-2 4m6-4l3 4m-5-10l2 3 4 1m-9 1l3-5 3 1"/></svg>`,
    bolt: `<svg viewBox="0 0 24 24" width="50%" height="50%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
    flame: `<svg viewBox="0 0 24 24" width="50%" height="50%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.3 3.2-1.8 5.2-3.4 6.8C7.2 10.2 6 11.6 6 14a6 6 0 0 0 12 0c0-3.7-2.2-7.1-6-12z"/></svg>`,
    star: `<svg viewBox="0 0 24 24" width="50%" height="50%" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`
};

export const AVATAR_COLORS = [
    '#0B0F17',
    '#0069F8',
    '#C015FF',
    '#00B894',
    '#475569',
    '#E11D48'
];

const DEFAULT_AVATAR = { icon: 'initials', color: '#0069F8', photoUrl: '' };
const DEFAULT_PRS = { pr5k: '', pr10k: '', pr21k: '', pr42k: '' };

function getNameInitials(name) {
    const parts = String(name || localStorage.getItem('userName') || 'AT')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0) return 'AT';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function sanitizeAvatarUrl(raw) {
    const url = String(raw || '').trim();
    if (!url) return '';
    if (/^(https?:\/\/|data:image\/(jpeg|jpg|png|webp);base64,)/i.test(url)) {
        return url;
    }
    return '';
}

function normalizeAvatar(cfg, fallbackPhotoUrl = '') {
    const merged = { ...DEFAULT_AVATAR, ...(cfg || {}) };
    if (!Object.prototype.hasOwnProperty.call(AVATAR_ICONS, merged.icon)) {
        merged.icon = DEFAULT_AVATAR.icon;
    }
    if (!AVATAR_COLORS.includes(String(merged.color).toUpperCase())) {
        merged.color = DEFAULT_AVATAR.color;
    }
    const explicitPhoto = typeof cfg?.photoUrl === 'string' ? sanitizeAvatarUrl(cfg.photoUrl) : undefined;
    merged.photoUrl = explicitPhoto !== undefined ? explicitPhoto : sanitizeAvatarUrl(fallbackPhotoUrl);
    return merged;
}

export function getSavedAvatarConfig(profile) {
    if (profile?.avatar_config) {
        return normalizeAvatar(profile.avatar_config, profile.avatar_url || '');
    }
    try {
        const raw = localStorage.getItem(AVATAR_STORAGE_KEY);
        return normalizeAvatar(raw ? JSON.parse(raw) : null, profile?.avatar_url || '');
    } catch {
        return normalizeAvatar(null, profile?.avatar_url || '');
    }
}

export function renderAvatarInto(el, config, userName = '') {
    if (!el) return;
    const cfg = normalizeAvatar(config);
    const photoUrl = sanitizeAvatarUrl(cfg.photoUrl);

    const renderFallback = () => {
        el.innerHTML = '';
        el.style.backgroundColor = cfg.color;
        el.style.color = '#FFFFFF';
        el.style.borderColor = 'transparent';

        if (cfg.icon === 'initials') {
            const span = document.createElement('span');
            span.className = 'avatar-initials';
            span.textContent = getNameInitials(userName);
            el.appendChild(span);
            return;
        }

        el.innerHTML = AVATAR_ICONS[cfg.icon] || AVATAR_ICONS.runner;
    };

    if (photoUrl) {
        const existingImg = el.querySelector('img.avatar-photo-img');
        if (
            existingImg &&
            existingImg.dataset.src === photoUrl &&
            existingImg.complete &&
            existingImg.naturalWidth > 0
        ) {
            return;
        }

        el.innerHTML = '';
        const img = document.createElement('img');
        img.className = 'avatar-photo-img';
        img.referrerPolicy = 'no-referrer';
        img.decoding = 'async';
        img.dataset.src = photoUrl;
        img.src = photoUrl;
        img.alt = '';
        img.onerror = () => {
            renderFallback();
        };
        el.appendChild(img);
        el.style.backgroundColor = 'var(--bg-card)';
        el.style.color = 'var(--text-main)';
        el.style.borderColor = 'var(--border-subtle)';
        return;
    }

    renderFallback();
}

function cropSquareAvatarFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('Formato de imagem não suportado.'));
            img.onload = () => {
                const size = 320;
                const minSide = Math.min(img.width, img.height);
                const sx = Math.max(0, (img.width - minSide) / 2);
                const sy = Math.max(0, (img.height - minSide) / 2);

                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                canvas.toBlob(
                    (blob) => resolve({ blob, dataUrl }),
                    'image/jpeg',
                    0.85
                );
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

export function initTheme() {
    localStorage.removeItem('treximo_theme');
    const saved = localStorage.getItem(THEME_STORAGE_KEY) || 'light';
    applyTheme(saved, { persist: false });
    return saved;
}

export function applyTheme(theme, { persist = true } = {}) {
    const mode = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', mode);
    if (persist) {
        localStorage.setItem(THEME_STORAGE_KEY, mode);
    }

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', mode === 'dark' ? '#0B0F17' : '#FAFAF9');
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

export function getSavedShoes(profile) {
    if (Array.isArray(profile?.shoes) && profile.shoes.length > 0) {
        return profile.shoes;
    }
    try {
        const raw = localStorage.getItem(SHOES_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

async function saveShoesStorageAndCloud({ supabase, userId, shoes }) {
    try {
        localStorage.setItem(SHOES_STORAGE_KEY, JSON.stringify(shoes));
    } catch {
        // Ignore storage quota errors
    }
    if (supabase && userId) {
        try {
            await supabase.from('profiles').update({ shoes }).eq('id', userId);
        } catch {
            // Persisted locally even before migration 008
        }
    }
}

/**
 * Adds distanceKm from a completed GPS run to the active shoe (or first shoe in rotation).
 */
export async function addKmToActiveShoe({ supabase, userId, profile, deltaKm }) {
    const added = Number(deltaKm) || 0;
    const shoes = getSavedShoes(profile).map((s) => ({ ...s }));
    if (added <= 0 || shoes.length === 0) return { shoes, warning: null };

    let idx = shoes.findIndex((s) => s.active);
    if (idx < 0) idx = 0;

    const target = shoes[idx];
    const nextKm = Number(((Number(target.km) || 0) + added).toFixed(1));
    const maxKm = Math.max(100, Number(target.maxKm) || 600);
    shoes[idx] = { ...target, km: nextKm, active: true };

    await saveShoesStorageAndCloud({ supabase, userId, shoes });

    const ratio = nextKm / maxKm;
    const warning =
        ratio >= 0.85
            ? `Os ${target.name} chegaram a ${Math.round(ratio * 100)}% do limite (${nextKm.toFixed(0)} km).`
            : null;
    return { shoes, shoe: shoes[idx], warning };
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

    const safeTitle = String(title || 'TREINO TREXO').replace(/[\r\n,;]/g, ' ');
    const safeLocation = String(location || '').replace(/[\r\n,;]/g, ' ');

    const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//trexo//Run Club//PT',
        'BEGIN:VEVENT',
        `UID:trexo-${Date.now()}@trexo.app`,
        `DTSTAMP:${toIcsDate(now)}`,
        `DTSTART:${toIcsDate(start)}`,
        `DTEND:${toIcsDate(end)}`,
        `SUMMARY:${safeTitle} (${groupCode || 'trexo'})`,
        `LOCATION:${safeLocation}`,
        'DESCRIPTION:Treino de grupo organizado no trexo. Faz check-in do teu ritmo na app!',
        'BEGIN:VALARM',
        'TRIGGER:-PT30M',
        'ACTION:DISPLAY',
        'DESCRIPTION:Treino trexo começa em 30 minutos!',
        'END:VALARM',
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trexo-${(groupCode || 'treino').toLowerCase()}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Evento guardado para o calendário.', 2600, 'volt');
}

export function createProfileHubController({
    supabase,
    getCurrentUser,
    getCurrentProfile,
    getGroupInfo,
    getEffectiveRole,
    getActiveGroupCode,
    getActiveUserName,
    onBack,
    onEditDetails,
    onSwitchGroup,
    onLogout,
    onOpenRunStory,
    onAvatarChanged
}) {
    const backBtn = document.getElementById('profileHubBackBtn');
    const editDetailsBtn = document.getElementById('profileEditDetailsBtn');
    const toggleAvatarPickerBtn = document.getElementById('toggleAvatarPickerBtn');
    const avatarPickerBlock = document.getElementById('avatarPickerBlock');
    const hubLogoutBtn = document.getElementById('profileHubLogoutBtn');
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    const heroAvatarEl = document.getElementById('profileHubAvatar');
    const avatarPhotoBadgeBtn = document.getElementById('avatarPhotoBadgeBtn');
    const avatarPhotoInput = document.getElementById('avatarPhotoInput');
    const avatarUploadPhotoBtn = document.getElementById('avatarUploadPhotoBtn');
    const avatarRemovePhotoBtn = document.getElementById('avatarRemovePhotoBtn');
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

    // Optional Body Metrics (moved out of initial onboarding to reduce friction)
    const bodyForm = document.getElementById('profileBodyForm');
    const bodyHeightInput = document.getElementById('profileHubHeight');
    const bodyWeightInput = document.getElementById('profileHubWeight');

    // Splits Calculator
    const splitPaceRange = document.getElementById('splitPaceRange');
    const splitPaceValueEl = document.getElementById('splitPaceValue');
    const split5kEl = document.getElementById('split5k');
    const split10kEl = document.getElementById('split10k');
    const split21kEl = document.getElementById('split21k');
    const split42kEl = document.getElementById('split42k');

    // Shoes tracker & 7-Day Chart & Run History
    const shoesListEl = document.getElementById('profileShoesList');
    const addShoeForm = document.getElementById('profileAddShoeForm');
    const shoeNameInput = document.getElementById('shoeNameInput');
    const shoeMaxKmInput = document.getElementById('shoeMaxKmInput');
    const weeklyChartEl = document.getElementById('profileWeeklyChart');
    const runHistoryListEl = document.getElementById('profileRunHistoryList');

    let avatarConfig = getSavedAvatarConfig(null);
    let currentShoes = [];

    if (backBtn) backBtn.addEventListener('click', onBack);
    if (editDetailsBtn) editDetailsBtn.addEventListener('click', onEditDetails);
    if (toggleAvatarPickerBtn && avatarPickerBlock) {
        toggleAvatarPickerBtn.addEventListener('click', () => {
            const isHidden = avatarPickerBlock.classList.toggle('hidden');
            toggleAvatarPickerBtn.textContent = isHidden ? 'Personalizar avatar' : 'Fechar avatar';
        });
    }
    if (hubLogoutBtn && typeof onLogout === 'function') {
        hubLogoutBtn.addEventListener('click', onLogout);
    }

    function syncThemeBtn() {
        if (!themeToggleBtn) return;
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        themeToggleBtn.textContent = isDark ? 'Modo Claro' : 'Modo Escuro';
    }

    if (themeToggleBtn) {
        syncThemeBtn();
        themeToggleBtn.addEventListener('click', () => {
            const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
            applyTheme(isDark ? 'light' : 'dark');
            syncThemeBtn();
            showToast(isDark ? 'Tema claro.' : 'Tema escuro.', 2000, 'light');
        });
    }

    async function persistAvatar(nextConfig, { syncAvatarUrl = false } = {}) {
        avatarConfig = normalizeAvatar({ ...avatarConfig, ...nextConfig });
        try {
            localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(avatarConfig));
        } catch {
            // Ignore localStorage quota limits if dataUrl fallback was large
        }

        const uName = getActiveUserName();
        renderAvatarInto(heroAvatarEl, avatarConfig, uName);
        if (typeof onAvatarChanged === 'function') onAvatarChanged(avatarConfig, uName);
        renderAvatarPickers();

        if (supabase) {
            const user = getCurrentUser();
            if (user) {
                try {
                    const updatePayload = { avatar_config: avatarConfig };
                    if (syncAvatarUrl) {
                        updatePayload.avatar_url = avatarConfig.photoUrl || '';
                    }
                    await supabase
                        .from('profiles')
                        .update(updatePayload)
                        .eq('id', user.id);
                } catch {
                    // Saved locally even before migration 004
                }
            }
        }
    }

    function openAvatarFilePicker() {
        if (!avatarPhotoInput) return;
        avatarPhotoInput.value = '';
        avatarPhotoInput.click();
    }

    if (heroAvatarEl) {
        heroAvatarEl.addEventListener('click', openAvatarFilePicker);
        heroAvatarEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openAvatarFilePicker();
            }
        });
    }
    if (avatarPhotoBadgeBtn) avatarPhotoBadgeBtn.addEventListener('click', openAvatarFilePicker);
    if (avatarUploadPhotoBtn) avatarUploadPhotoBtn.addEventListener('click', openAvatarFilePicker);

    if (avatarRemovePhotoBtn) {
        avatarRemovePhotoBtn.addEventListener('click', async () => {
            await persistAvatar({ photoUrl: '' }, { syncAvatarUrl: true });
            showToast('Foto removida.', 2000, 'light');
        });
    }

    if (avatarPhotoInput) {
        avatarPhotoInput.addEventListener('change', async () => {
            const file = avatarPhotoInput.files?.[0];
            if (!file) return;

            if (avatarUploadPhotoBtn) {
                avatarUploadPhotoBtn.disabled = true;
                avatarUploadPhotoBtn.textContent = 'A guardar...';
            }

            try {
                const { blob, dataUrl } = await cropSquareAvatarFile(file);
                let finalUrl = dataUrl;
                const user = getCurrentUser();

                if (supabase && user?.id && blob) {
                    try {
                        const filePath = `${user.id}/avatar_${Date.now()}.jpg`;
                        const { error: uploadError } = await supabase.storage
                            .from('treximo-photos')
                            .upload(filePath, blob, { contentType: 'image/jpeg', upsert: false });
                        if (!uploadError) {
                            const { data: urlData } = supabase.storage
                                .from('treximo-photos')
                                .getPublicUrl(filePath);
                            if (urlData?.publicUrl) finalUrl = urlData.publicUrl;
                        }
                    } catch {
                        // Fall back to compressed local preview
                    }
                }

                await persistAvatar({ photoUrl: finalUrl }, { syncAvatarUrl: true });
                showToast('Foto de perfil atualizada.', 2200, 'volt');
            } catch (err) {
                console.error('Erro ao carregar foto de avatar:', err);
                showToast(err?.message || 'Não foi possível usar essa imagem.', 2800, 'error');
            } finally {
                if (avatarUploadPhotoBtn) {
                    avatarUploadPhotoBtn.disabled = false;
                    avatarUploadPhotoBtn.textContent = 'Foto da galeria';
                }
            }
        });
    }

    function renderAvatarPickers() {
        const hasPhoto = Boolean(sanitizeAvatarUrl(avatarConfig.photoUrl));
        if (avatarRemovePhotoBtn) {
            avatarRemovePhotoBtn.classList.toggle('hidden', !hasPhoto);
        }

        if (avatarIconsRow) {
            avatarIconsRow.innerHTML = '';
            const uName = getActiveUserName();
            Object.entries(AVATAR_ICONS).forEach(([key, content]) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                const isSelected = !hasPhoto && avatarConfig.icon === key;
                btn.className = `avatar-pick-btn${isSelected ? ' is-active' : ''}`;
                btn.setAttribute('aria-label', `Avatar ${key}`);
                if (key === 'initials') {
                    btn.textContent = getNameInitials(uName);
                } else {
                    btn.innerHTML = content;
                }
                btn.addEventListener('click', () =>
                    persistAvatar({ icon: key, photoUrl: '' }, { syncAvatarUrl: true })
                );
                avatarIconsRow.appendChild(btn);
            });
        }

        if (avatarColorsRow) {
            avatarColorsRow.innerHTML = '';
            AVATAR_COLORS.forEach((hex) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                const isSelected = !hasPhoto && avatarConfig.color === hex;
                btn.className = `color-dot-btn${isSelected ? ' is-active' : ''}`;
                btn.style.backgroundColor = hex;
                btn.setAttribute('aria-label', `Cor ${hex}`);
                btn.addEventListener('click', () =>
                    persistAvatar({ color: hex, photoUrl: '' }, { syncAvatarUrl: true })
                );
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

            if (supabase) {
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
            showToast('Recordes guardados.', 2400, 'volt');
        });
    }

    if (bodyForm) {
        bodyForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const hRaw = String(bodyHeightInput?.value || '').trim();
            const wRaw = String(bodyWeightInput?.value || '').trim();

            const heightVal = hRaw === '' ? null : Number(hRaw);
            const weightVal = wRaw === '' ? null : Number(wRaw);

            if (heightVal !== null && (Number.isNaN(heightVal) || heightVal < 100 || heightVal > 250)) {
                showToast('Indica uma altura entre 100 e 250 cm (ou deixa vazio).', 3000, 'error');
                return;
            }
            if (weightVal !== null && (Number.isNaN(weightVal) || weightVal < 30 || weightVal > 250)) {
                showToast('Indica um peso entre 30 e 250 kg (ou deixa vazio).', 3000, 'error');
                return;
            }

            const profile = getCurrentProfile();
            if (profile) {
                profile.height_cm = heightVal;
                profile.weight_kg = weightVal;
            }

            if (supabase) {
                const user = getCurrentUser();
                if (user?.id) {
                    try {
                        const { error } = await supabase
                            .from('profiles')
                            .update({ height_cm: heightVal, weight_kg: weightVal })
                            .eq('id', user.id);
                        if (error) {
                            // If DB still has NOT NULL before migration 010, only update non-null fields
                            const fallbackPatch = {};
                            if (heightVal !== null) fallbackPatch.height_cm = heightVal;
                            if (weightVal !== null) fallbackPatch.weight_kg = weightVal;
                            if (Object.keys(fallbackPatch).length > 0) {
                                await supabase.from('profiles').update(fallbackPatch).eq('id', user.id);
                            }
                        }
                    } catch (err) {
                        console.warn('Erro ao guardar dados físicos:', err);
                    }
                }
            }
            showToast('Dados físicos atualizados.', 2400, 'volt');
        });
    }

    function renderShoes() {
        if (!shoesListEl) return;
        shoesListEl.innerHTML = '';

        if (currentShoes.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'leaderboard-empty';
            empty.textContent = 'Adiciona os teus ténis para registar os quilómetros.';
            shoesListEl.appendChild(empty);
            return;
        }

        currentShoes.forEach((shoe) => {
            const km = Number(shoe.km) || 0;
            const maxKm = Math.max(100, Number(shoe.maxKm) || 600);
            const pct = Math.min(100, Math.round((km / maxKm) * 100));
            const isWorn = pct >= 85;

            const card = document.createElement('div');
            card.className = `shoe-card${shoe.active ? ' is-active' : ''}`;

            const head = document.createElement('div');
            head.className = 'shoe-card-head';

            const nameEl = document.createElement('div');
            nameEl.className = 'shoe-name';
            nameEl.textContent = shoe.name || 'Ténis';

            const kmEl = document.createElement('span');
            kmEl.className = `shoe-km-label${isWorn ? ' is-worn' : ''}`;
            kmEl.textContent = `${km.toFixed(1)} / ${maxKm} km (${pct}%)`;

            head.append(nameEl, kmEl);

            const track = document.createElement('div');
            track.className = 'shoe-bar-track';
            const fill = document.createElement('div');
            fill.className = `shoe-bar-fill${isWorn ? ' is-worn' : ''}`;
            fill.style.width = `${pct}%`;
            track.appendChild(fill);

            const actions = document.createElement('div');
            actions.className = 'shoe-actions';

            const activeBtn = document.createElement('button');
            activeBtn.type = 'button';
            activeBtn.className = `shoe-select-btn${shoe.active ? ' is-selected' : ''}`;
            activeBtn.textContent = shoe.active ? 'Ativos na corrida' : 'Usar nas corridas';
            activeBtn.addEventListener('click', async () => {
                currentShoes = currentShoes.map((s) => ({ ...s, active: s.id === shoe.id }));
                const profile = getCurrentProfile();
                if (profile) profile.shoes = currentShoes;
                renderShoes();
                await saveShoesStorageAndCloud({
                    supabase,
                    userId: getCurrentUser()?.id,
                    shoes: currentShoes
                });
                showToast(`${shoe.name} ativos.`, 2000, 'volt');
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'shoe-del-btn';
            delBtn.textContent = 'Remover';
            delBtn.addEventListener('click', async () => {
                currentShoes = currentShoes.filter((s) => s.id !== shoe.id);
                if (currentShoes.length > 0 && !currentShoes.some((s) => s.active)) {
                    currentShoes[0].active = true;
                }
                const profile = getCurrentProfile();
                if (profile) profile.shoes = currentShoes;
                renderShoes();
                await saveShoesStorageAndCloud({
                    supabase,
                    userId: getCurrentUser()?.id,
                    shoes: currentShoes
                });
            });

            actions.append(activeBtn, delBtn);
            card.append(head, track, actions);
            shoesListEl.appendChild(card);
        });
    }

    if (addShoeForm) {
        addShoeForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = String(shoeNameInput?.value || '').trim();
            const maxKm = Math.max(100, Math.min(2000, Number(shoeMaxKmInput?.value) || 600));
            if (!name) {
                showToast('Escreve o modelo dos ténis.', 2400, 'error');
                return;
            }

            const newShoe = {
                id: `shoe-${Date.now()}`,
                name,
                km: 0,
                maxKm,
                active: currentShoes.length === 0
            };

            currentShoes = [...currentShoes, newShoe];
            const profile = getCurrentProfile();
            if (profile) profile.shoes = currentShoes;
            if (shoeNameInput) shoeNameInput.value = '';
            if (shoeMaxKmInput) shoeMaxKmInput.value = '600';

            renderShoes();
            await saveShoesStorageAndCloud({
                supabase,
                userId: getCurrentUser()?.id,
                shoes: currentShoes
            });
            showToast(`Ténis guardados: ${name}`, 2200, 'volt');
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
            empty.textContent = 'Sem corridas registadas.';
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

            if (Array.isArray(run.splits) && run.splits.length > 0) {
                const splitsRow = document.createElement('div');
                splitsRow.className = 'run-splits-row';
                run.splits.slice(0, 6).forEach((s) => {
                    const chip = document.createElement('span');
                    chip.className = 'run-split-chip';
                    chip.textContent = `KM${s.km} ${formatPaceFromSeconds(s.splitSec)}`;
                    splitsRow.appendChild(chip);
                });
                if (run.splits.length > 6) {
                    const moreChip = document.createElement('span');
                    moreChip.className = 'run-split-chip';
                    moreChip.textContent = `+${run.splits.length - 6}`;
                    splitsRow.appendChild(moreChip);
                }
                info.appendChild(splitsRow);
            }

            const actionsWrap = document.createElement('div');
            actionsWrap.className = 'run-history-actions';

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
            actionsWrap.appendChild(storyBtn);

            if (Array.isArray(run.routePoints) && run.routePoints.length >= 2) {
                const gpxBtn = document.createElement('button');
                gpxBtn.type = 'button';
                gpxBtn.className = 'run-history-gpx-btn';
                gpxBtn.textContent = 'GPX';
                gpxBtn.addEventListener('click', () => exportRunToGpx(run));
                actionsWrap.appendChild(gpxBtn);
            }

            card.append(miniSvg, info, actionsWrap);
            runHistoryListEl.appendChild(card);
        });
    }

    async function load() {
        const profile = getCurrentProfile();
        const uName = getActiveUserName();
        const gCode = getActiveGroupCode();

        avatarConfig = getSavedAvatarConfig(profile);
        renderAvatarInto(heroAvatarEl, avatarConfig, uName);
        renderAvatarPickers();
        if (avatarPickerBlock) avatarPickerBlock.classList.add('hidden');
        if (toggleAvatarPickerBtn) toggleAvatarPickerBtn.textContent = 'Personalizar avatar';

        if (nameEl) nameEl.textContent = uName;
        if (metaEl) {
            const groupInfo = typeof getGroupInfo === 'function' ? getGroupInfo() : null;
            const role = typeof getEffectiveRole === 'function' ? getEffectiveRole() : profile?.role;
            const groupLabel = groupInfo?.name || (gCode && gCode !== 'NO_GROUP' ? `Grupo ${gCode}` : 'Sem grupo');
            const pace = formatPaceFromSeconds(profile?.pace_avg) || '--:--';
            metaEl.textContent = `${getRoleLabel(role)} · ${groupLabel} · ${pace}/km`;
        }

        const prs = getSavedPRs(profile);
        if (pr5kInput) pr5kInput.value = prs.pr5k || '';
        if (pr10kInput) pr10kInput.value = prs.pr10k || '';
        if (pr21kInput) pr21kInput.value = prs.pr21k || '';
        if (pr42kInput) pr42kInput.value = prs.pr42k || '';

        if (bodyHeightInput) bodyHeightInput.value = profile?.height_cm || '';
        if (bodyWeightInput) bodyWeightInput.value = profile?.weight_kg || '';

        const initialPace = Math.max(210, Math.min(480, Number(profile?.pace_avg) || 315));
        if (splitPaceRange) splitPaceRange.value = String(initialPace);
        updateSplits(initialPace);

        currentShoes = getSavedShoes(profile);
        renderShoes();

        let runs = getRunHistory();
        const user = getCurrentUser();
        if (supabase && user) {
            try {
                let res = await supabase
                    .from('runs')
                    .select('id, distance_km, duration_sec, avg_pace_sec, route_points, splits, created_at')
                    .eq('user_id', user.id)
                    .order('created_at', { ascending: false })
                    .limit(30);

                if (res.error && String(res.error.message || '').includes('splits')) {
                    res = await supabase
                        .from('runs')
                        .select('id, distance_km, duration_sec, avg_pace_sec, route_points, created_at')
                        .eq('user_id', user.id)
                        .order('created_at', { ascending: false })
                        .limit(30);
                }

                const { data, error } = res;
                if (!error && Array.isArray(data) && data.length > 0) {
                    runs = data.map((r) => ({
                        id: r.id,
                        distanceKm: Number(r.distance_km) || 0,
                        durationSec: Number(r.duration_sec) || 0,
                        paceLabel:
                            r.avg_pace_sec > 0
                                ? `${formatPaceFromSeconds(r.avg_pace_sec)}/KM`
                                : '--:--/KM',
                        routePoints: Array.isArray(r.route_points) ? r.route_points : [],
                        splits: Array.isArray(r.splits) ? r.splits : [],
                        createdAt: r.created_at
                    }));
                }
            } catch (err) {
                console.warn('Erro ao carregar corridas do Supabase:', err);
            }
        }

        renderWeeklyChart(runs);
        renderRunHistory(runs);
        syncThemeBtn();
    }

    return { load };
}
