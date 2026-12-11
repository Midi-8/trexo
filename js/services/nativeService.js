// Native Capacitor Platform Bridge (StatusBar, Deep Links, Android Back Button)
// Safely no-ops on Web / PWA while activating native controls on Android & iOS.

import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';

export function isNativeApp() {
    try {
        return Capacitor.isNativePlatform();
    } catch {
        return false;
    }
}

export function getNativePlatform() {
    try {
        return Capacitor.getPlatform();
    } catch {
        return 'web';
    }
}

export async function syncNativeStatusBar(theme) {
    if (!isNativeApp()) return;
    const isDark = theme === 'dark';
    try {
        await StatusBar.setStyle({ style: isDark ? Style.Light : Style.Dark });
        if (getNativePlatform() === 'android') {
            await StatusBar.setBackgroundColor({
                color: isDark ? '#0B0F17' : '#FAFAF9'
            });
        }
    } catch {
        // Ignore on platforms where StatusBar API is unavailable
    }
}

export function initNativeAppLifecycle({ onDeepLink, onBackButton } = {}) {
    if (!isNativeApp()) return () => {};

    const syncFromDom = () => {
        const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
        syncNativeStatusBar(theme);
    };

    syncFromDom();

    const themeObserver = new MutationObserver(syncFromDom);
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
    });

    const handles = [];

    if (typeof onDeepLink === 'function') {
        CapApp.addListener('appUrlOpen', ({ url }) => {
            if (url) onDeepLink(url);
        })
            .then((h) => handles.push(h))
            .catch(() => {});
    }

    if (typeof onBackButton === 'function') {
        CapApp.addListener('backButton', (event) => {
            onBackButton(event);
        })
            .then((h) => handles.push(h))
            .catch(() => {});
    }

    return () => {
        themeObserver.disconnect();
        handles.forEach((h) => h?.remove?.());
    };
}
