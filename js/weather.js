// Real Training Weather & Runner Gear Tip via Open-Meteo (free, no API key)

const WEATHER_CACHE_PREFIX = 'trexo_weather_v1_';
const WEATHER_TTL_MS = 30 * 60 * 1000;
const WEATHER_TIMEOUT_MS = 5000;

function readWeatherCache(cacheKey) {
    try {
        const raw = sessionStorage.getItem(cacheKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || Date.now() - parsed.ts > WEATHER_TTL_MS) {
            sessionStorage.removeItem(cacheKey);
            return null;
        }
        return parsed.data;
    } catch {
        return null;
    }
}

function writeWeatherCache(cacheKey, data) {
    try {
        sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), data }));
    } catch {
        // Ignore storage quota errors
    }
}

async function fetchJsonWithTimeout(url, timeoutMs = WEATHER_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;
        return await res.json();
    } finally {
        clearTimeout(timer);
    }
}

function isRainyCode(code) {
    return (
        (code >= 51 && code <= 67) ||
        (code >= 80 && code <= 82) ||
        (code >= 95 && code <= 99)
    );
}

function mapWeatherCode(code) {
    if (code === 0) return { condition: 'Céu limpo' };
    if (code >= 1 && code <= 3) return { condition: 'Pouco nublado' };
    if (code === 45 || code === 48) return { condition: 'Nevoeiro' };
    if (code >= 71 && code <= 77) return { condition: 'Neve' };
    if (code >= 95 && code <= 99) return { condition: 'Trovoada' };
    if (isRainyCode(code)) return { condition: 'Chuva' };
    return { condition: 'Nublado' };
}

function getGearTip({ tempC, rainProb, windKmh, weatherCode }) {
    let tip = 'T-shirt leve';
    if (rainProb >= 45 || isRainyCode(weatherCode)) {
        tip = 'Levar impermeável';
    } else if (tempC <= 8) {
        tip = 'Roupa térmica e corta-vento';
    } else if (tempC <= 14) {
        tip = 'Manga comprida';
    } else if (tempC > 21) {
        tip = 'Roupa leve e água';
    }

    if (windKmh >= 28) {
        tip += ' · vento forte';
    }
    return tip;
}

async function geocodeLocation(location) {
    const clean = String(location || '').trim();
    if (!clean) return null;

    const candidates = [clean];
    const commaParts = clean
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length >= 3);
    if (commaParts.length > 1) {
        candidates.push(commaParts[commaParts.length - 1]);
    }
    const spaceParts = clean.split(/\s+/).filter((p) => p.length >= 3);
    if (spaceParts.length > 1) {
        const lastWord = spaceParts[spaceParts.length - 1];
        if (!candidates.includes(lastWord)) candidates.push(lastWord);
    }

    for (const query of candidates) {
        const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=pt&format=json`;
        const data = await fetchJsonWithTimeout(url);
        const match = data?.results?.[0];
        if (match && typeof match.latitude === 'number' && typeof match.longitude === 'number') {
            return {
                lat: match.latitude,
                lon: match.longitude,
                resolvedPlace: match.name || query
            };
        }
    }

    return null;
}

function getTargetHourPrefix(scheduleTime) {
    const now = new Date();
    const match = String(scheduleTime || '').match(/(\d{1,2})[:h](\d{2})?/i);
    const targetHour = match ? Math.min(23, Math.max(0, parseInt(match[1], 10))) : now.getHours();
    const targetMin = match && match[2] ? Math.min(59, Math.max(0, parseInt(match[2], 10))) : 0;

    const target = new Date(now);
    target.setHours(targetHour, targetMin, 0, 0);
    if (match && target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
    }

    const yyyy = target.getFullYear();
    const mm = String(target.getMonth() + 1).padStart(2, '0');
    const dd = String(target.getDate()).padStart(2, '0');
    const hh = String(target.getHours()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:00`;
}

const inFlightWeather = new Map();

export async function fetchTrainingWeather({ location, scheduleTime, lat = null, lng = null }) {
    const loc = String(location || '').trim();
    const numLat = lat != null ? Number(lat) : NaN;
    const numLng = lng != null ? Number(lng) : NaN;
    const hasCoords = Number.isFinite(numLat) && Number.isFinite(numLng);
    if (!loc && !hasCoords) return null;

    const timeKey = String(scheduleTime || '').trim();
    const locKey = hasCoords ? `${numLat.toFixed(3)},${numLng.toFixed(3)}` : loc.toLowerCase();
    const cacheKey = `${WEATHER_CACHE_PREFIX}${locKey}|${timeKey.toLowerCase()}`;
    const cached = readWeatherCache(cacheKey);
    if (cached) return cached;

    if (inFlightWeather.has(cacheKey)) {
        return inFlightWeather.get(cacheKey);
    }

    const promise = (async () => {
        try {
            const geo = hasCoords
                ? { lat: numLat, lon: numLng, resolvedPlace: loc || 'Localização GPS' }
                : await geocodeLocation(loc);
            if (!geo) return null;

            const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${geo.lat}&longitude=${geo.lon}&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m&forecast_days=2&timezone=auto`;
            const forecast = await fetchJsonWithTimeout(forecastUrl);
            const hourly = forecast?.hourly;
            if (!hourly || !Array.isArray(hourly.time) || hourly.time.length === 0) {
                return null;
            }

            const targetPrefix = getTargetHourPrefix(timeKey);
            let idx = hourly.time.indexOf(targetPrefix);
            if (idx === -1) {
                const targetHourOnly = targetPrefix.slice(11, 13);
                idx = hourly.time.findIndex((t) => t.slice(11, 13) === targetHourOnly);
            }
            if (idx === -1) idx = 0;

            const tempC = Math.round(Number(hourly.temperature_2m?.[idx]) || 0);
            const rainProb = Math.round(Number(hourly.precipitation_probability?.[idx]) || 0);
            const windKmh = Math.round(Number(hourly.wind_speed_10m?.[idx]) || 0);
            const weatherCode = Number(hourly.weather_code?.[idx]) || 0;

            const { condition } = mapWeatherCode(weatherCode);
            const gearTip = getGearTip({ tempC, rainProb, windKmh, weatherCode });

            const result = {
                tempC,
                rainProb,
                windKmh,
                condition,
                gearTip,
                resolvedPlace: geo.resolvedPlace
            };

            writeWeatherCache(cacheKey, result);
            return result;
        } catch {
            return null;
        } finally {
            inFlightWeather.delete(cacheKey);
        }
    })();

    inFlightWeather.set(cacheKey, promise);
    return promise;
}
