// Capacitor-ready Geolocation Service
// Swap internal calls to @capacitor/geolocation when packaging natively without touching UI code.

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
            window?.Capacitor?.Plugins?.Geolocation ||
                (typeof navigator !== 'undefined' && navigator.geolocation)
        );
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

        const nativeGeo = window?.Capacitor?.Plugins?.Geolocation;
        if (nativeGeo?.watchPosition) {
            let nativeId = null;
            const promise = nativeGeo.watchPosition(opts, (pos, err) => {
                if (err) {
                    onError?.(err);
                    return;
                }
                if (pos?.coords) {
                    onPosition({
                        latitude: pos.coords.latitude,
                        longitude: pos.coords.longitude,
                        accuracy: pos.coords.accuracy ?? 10,
                        timestamp: pos.timestamp || Date.now()
                    });
                }
            });
            Promise.resolve(promise).then((id) => {
                nativeId = id;
            });
            return { type: 'capacitor', getId: () => nativeId };
        }

        if (!navigator.geolocation) {
            onError?.(new Error('Geolocation API unavailable'));
            return null;
        }

        const webId = navigator.geolocation.watchPosition(
            (pos) => {
                onPosition({
                    latitude: pos.coords.latitude,
                    longitude: pos.coords.longitude,
                    accuracy: pos.coords.accuracy,
                    timestamp: pos.timestamp || Date.now()
                });
            },
            (err) => onError?.(err),
            opts
        );
        return { type: 'web', id: webId };
    },

    clearWatch(handle) {
        if (!handle) return;
        if (handle.type === 'capacitor') {
            const id = handle.getId?.();
            if (id != null) {
                window?.Capacitor?.Plugins?.Geolocation?.clearWatch({ id }).catch?.(() => {});
            }
            return;
        }
        if (handle.type === 'web' && handle.id != null && navigator.geolocation) {
            navigator.geolocation.clearWatch(handle.id);
        }
    }
};
