// Supabase client & shared data helpers

import { createClient } from '@supabase/supabase-js';
import { isNativeApp } from './services/nativeService.js';

export const NATIVE_OAUTH_REDIRECT = 'pt.midi8.treximo://auth-callback';

export const SUPABASE_URL =
    import.meta.env.VITE_SUPABASE_URL || 'https://uslkwgjhiokbveaegsbn.supabase.co';
export const SUPABASE_KEY =
    import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_o8KSgp6Ij2Ia3llmsXGwLQ_jA14M8jS';
export const GITHUB_PAGES_REDIRECT = 'https://midi-8.github.io/treximo/';
export const REQUEST_TIMEOUT_MS = 8000;

export function createSupabaseClient() {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
        console.error('Configuração Supabase em falta.');
        return null;
    }
    return createClient(SUPABASE_URL, SUPABASE_KEY);
}

export function getOAuthRedirectUrl() {
    if (isNativeApp()) {
        return NATIVE_OAUTH_REDIRECT;
    }
    if (window.location.hostname === 'midi-8.github.io') {
        return GITHUB_PAGES_REDIRECT;
    }
    return `${window.location.origin}${window.location.pathname}`;
}

export function withTimeout(
    promise,
    ms = REQUEST_TIMEOUT_MS,
    message = 'O servidor demorou demasiado a responder.'
) {
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}

export function parsePaceToSeconds(paceRaw) {
    const value = String(paceRaw || '').trim();
    if (!value) return 0;

    if (value.includes(':')) {
        const parts = value.split(':');
        if (parts.length !== 2) return 0;
        const minutes = parseInt(parts[0], 10);
        const seconds = parseInt(parts[1], 10);
        if (
            Number.isNaN(minutes) ||
            Number.isNaN(seconds) ||
            minutes < 0 ||
            seconds < 0 ||
            seconds >= 60
        ) {
            return 0;
        }
        return minutes * 60 + seconds;
    }

    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : 0;
}

export function formatPaceFromSeconds(totalSeconds) {
    const num = Number(totalSeconds);
    if (!Number.isFinite(num) || num <= 0) return '';
    const mins = Math.floor(num / 60);
    const secs = Math.round(num % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
