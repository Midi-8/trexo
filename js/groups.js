// Group Invite Links, Group Codes & Role Helpers

import { showToast } from './ui.js';

const INVITE_STORAGE_KEY = 'treximo_pending_group_code';

export function isGroupOwnerRole(role) {
    return role === 'owner' || role === 'captain';
}

export function isGroupAdminRole(role) {
    return role === 'owner' || role === 'admin' || role === 'captain';
}

export function getRoleLabel(role) {
    if (isGroupOwnerRole(role)) return 'Criador';
    if (role === 'admin') return 'Admin';
    return 'Corredor';
}

export function sanitizeGroupCode(raw) {
    return String(raw || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, '')
        .slice(0, 16);
}

/**
 * Reads ?group=CODE from the URL when the app loads and persists it in sessionStorage
 * so it survives OAuth redirects or email registration.
 */
export function captureInviteGroupCode() {
    const params = new URLSearchParams(window.location.search);
    const code = sanitizeGroupCode(params.get('group'));
    if (code) {
        sessionStorage.setItem(INVITE_STORAGE_KEY, code);
    }
    return code || getPendingInviteGroup();
}

export function getPendingInviteGroup() {
    return sanitizeGroupCode(sessionStorage.getItem(INVITE_STORAGE_KEY));
}

export function clearPendingInviteGroup() {
    sessionStorage.removeItem(INVITE_STORAGE_KEY);
}

export function generateGroupCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 3; i++) {
        suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    return `TRX${suffix}`;
}

export function buildInviteLink(groupCode) {
    const clean = sanitizeGroupCode(groupCode);
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?group=${encodeURIComponent(clean)}`;
}

export async function shareGroupInvite(groupCode) {
    const clean = sanitizeGroupCode(groupCode);
    if (!clean || clean === 'NO_GROUP') {
        showToast('Define primeiro o código do teu grupo.', 2500, 'error');
        return;
    }

    const inviteUrl = buildInviteLink(clean);
    const shareData = {
        title: `Junta-te ao grupo ${clean} no tréximo`,
        text: `Entra no meu grupo de corrida (${clean}) no tréximo!`,
        url: inviteUrl
    };

    if (navigator.share) {
        try {
            await navigator.share(shareData);
            return;
        } catch (err) {
            if (err?.name === 'AbortError') return;
        }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
            await navigator.clipboard.writeText(inviteUrl);
            showToast(`Link de convite copiado (${clean})!`, 3000, 'volt');
            return;
        } catch {
            // Fall back to prompt below
        }
    }

    window.prompt('Copia o link de convite do grupo:', inviteUrl);
}
