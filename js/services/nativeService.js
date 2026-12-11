// Native Capacitor Platform Bridge (StatusBar, Deep Links, Android Back Button)
// Zero-overhead on Web/PWA: Capacitor plugins are dynamically imported ONLY inside native Android/iOS shells.

export function isNativeApp() {
    try {
        return Boolean(
            typeof window !== 'undefined' &&
                window.Capacitor &&
                typeof window.Capacitor.isNativePlatform === 'function' &&
                window.Capacitor.isNativePlatform()
        );
    } catch {
        return false;
    }
}

export function getNativePlatform() {
    try {
        if (typeof window !== 'undefined' && typeof window.Capacitor?.getPlatform === 'function') {
            return window.Capacitor.getPlatform();
        }
    } catch {
        // Ignore
    }
    return 'web';
}

let statusBarModPromise = null;
function loadStatusBar() {
    if (!statusBarModPromise) {
        statusBarModPromise = import('@capacitor/status-bar').catch(() => null);
    }
    return statusBarModPromise;
}

export async function syncNativeStatusBar(theme) {
    if (!isNativeApp()) return;
    const mod = await loadStatusBar();
    if (!mod?.StatusBar) return;
    const isDark = theme === 'dark';
    try {
        await mod.StatusBar.setStyle({ style: isDark ? mod.Style.Light : mod.Style.Dark });
        if (getNativePlatform() === 'android') {
            await mod.StatusBar.setBackgroundColor({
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

    import('@capacitor/app')
        .then(({ App: CapApp }) => {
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
        })
        .catch(() => {});

    return () => {
        themeObserver.disconnect();
        handles.forEach((h) => h?.remove?.());
    };
}
