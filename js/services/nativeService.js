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

export async function syncNativeStatusBar() {
    if (!isNativeApp()) return;
    const mod = await loadStatusBar();
    if (!mod?.StatusBar) return;
    try {
        await mod.StatusBar.setStyle({ style: mod.Style.Dark });
        if (getNativePlatform() === 'android') {
            await mod.StatusBar.setBackgroundColor({ color: '#FAFAF9' });
        }
    } catch {
        // Ignore on platforms where StatusBar API is unavailable
    }
}

export function initNativeAppLifecycle({ onDeepLink, onBackButton } = {}) {
    if (!isNativeApp()) return () => {};

    syncNativeStatusBar();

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
        handles.forEach((h) => h?.remove?.());
    };
}
