// Capacitor-ready Geolocation Service
// Lazy-loads @capacitor/geolocation ONLY on native Android/iOS so Web/PWA pays 0 KB overhead.

import { isNativeApp } from './nativeService.js';

let geoModPromise = null;
function loadNativeGeo() {
    if (!geoModPromise) {
        geoModPromise = import('@capacitor/geolocation').then((m) => m.Geolocation);
    }
    return geoModPromise;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

export const geoService = {
    isSupported() {
        return Boolean(
            isNativeApp() || (typeof navigator !== 'undefined' && navigator.geolocation)
        );
    },

    async ensurePermissions() {
        if (!isNativeApp()) return true;
        try {
            const Geolocation = await loadNativeGeo();
            const current = await Geolocation.checkPermissions();
            if (current.location === 'granted' || current.coarseLocation === 'granted') {
                return true;
            }
            const requested = await Geolocation.requestPermissions();
            return requested.location === 'granted' || requested.coarseLocation === 'granted';
        } catch {
            return false;
        }
    },

    /**
     * Starts watching device GPS position. Returns an opaque watch handle.
     */
    watchPosition(onPosition, onError, options = {}) {
        const opts = {
            enableHighAccuracy: true,
            maximumAge: 3000,
            timeout: 10000,
            ...options
        };

        if (isNativeApp()) {
            const handle = { type: 'capacitor', id: null, cancelled: false };

            (async () => {
                const allowed = await this.ensurePermissions();
                if (handle.cancelled) return;
                if (!allowed) {
                    onError?.(new Error('Permissão de localização recusada.'));
                    return;
                }

                try {
                    const Geolocation = await loadNativeGeo();
                    const watchId = await Geolocation.watchPosition(opts, (pos, err) => {
                        if (handle.cancelled) return;
                        if (err) {
                            onError?.(err);
                            return;
                        }
                        if (pos?.coords) {
                            onPosition({
                                latitude: pos.coords.latitude,
                                longitude: pos.coords.longitude,
                                accuracy: pos.coords.accuracy ?? 10,
                                speed: typeof pos.coords.speed === 'number' ? pos.coords.speed : null,
                                timestamp: pos.timestamp || Date.now()
                            });
                        }
                    });
                    if (handle.cancelled) {
                        await Geolocation.clearWatch({ id: watchId }).catch(() => {});
                    } else {
                        handle.id = watchId;
                    }
                } catch (err) {
                    if (!handle.cancelled) onError?.(err);
                }
            })();

            return handle;
        }

        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            onError?.(new Error('Geolocation API unavailable'));
            return null;
        }

        const webId = navigator.geolocation.watchPosition(
            (pos) => {
                onPosition({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                    accuracy: pos.coords.accuracy,
                    speed: typeof pos.coords.speed === 'number' ? pos.coords.speed : null,
                    timestamp: pos.timestamp || Date.now()
                });
            },
            (err) => onError?.(err),
            opts
        );
        return { type: 'web', id: webId };
    },

    async getCurrentPosition(options = {}) {
        const opts = {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 15000,
            ...options
        };

        if (isNativeApp()) {
            const allowed = await this.ensurePermissions();
            if (!allowed) throw new Error('Permissão de localização recusada.');
            const Geolocation = await loadNativeGeo();
            const pos = await Geolocation.getCurrentPosition(opts);
            return {
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy ?? 10
            };
        }

        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            throw new Error('Geolocalização indisponível neste dispositivo.');
        }

        return new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(
                (pos) =>
                    resolve({
                        latitude: pos.coords.latitude,
                        longitude: pos.coords.longitude,
                        accuracy: pos.coords.accuracy ?? 10
                    }),
                (err) => reject(err),
                opts
            );
        });
    },

    clearWatch(handle) {
        if (!handle) return;
        if (handle.type === 'capacitor') {
            handle.cancelled = true;
            if (handle.id != null) {
                loadNativeGeo()
                    .then((Geolocation) => Geolocation.clearWatch({ id: handle.id }))
                    .catch(() => {});
            }
            return;
        }
        if (handle.type === 'web' && handle.id != null && navigator.geolocation) {
            navigator.geolocation.clearWatch(handle.id);
        }
    }
};
