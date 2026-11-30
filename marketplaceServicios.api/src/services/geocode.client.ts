import { performance } from 'perf_hooks';
import { moduleLogger } from '../config/logger';

/*
 * Cliente de geocodificación (Nominatim / OpenStreetMap).
 * ÚNICO módulo de la app que hace HTTP a este proveedor externo.
 *
 * Config (env):
 *   NOMINATIM_BASE_URL          por defecto https://nominatim.openstreetmap.org
 *   NOMINATIM_USER_AGENT        identifica a la app ante Nominatim (su política lo exige)
 *   EXTERNAL_SERVICE_TIMEOUT_MS por defecto 5000 (incluye conexión y lectura del cuerpo)
 *
 * Política de uso de Nominatim público: máx. 1 petición/segundo y User-Agent propio.
 * Aquí se espacian las llamadas al menos MIN_INTERVAL_MS dentro del proceso.
 *
 * Resultado:
 *   - { lat, lon, displayName }  si hay coincidencia
 *   - null                       si Nominatim responde bien pero sin resultados
 *   - lanza ExternalServiceError (code EXTERNAL_SERVICE_ERROR):
 *       503 → timeout, red caída, 429 o 5xx del proveedor (no disponible, reintentar después)
 *       502 → respuesta inválida (no JSON, forma inesperada, coordenadas fuera de rango, otro 4xx)
 */

const log = moduleLogger('geocode');

const DEFAULT_BASE_URL = 'https://nominatim.openstreetmap.org';
const DEFAULT_USER_AGENT = 'marketplace-servicios-api/1.0';
const DEFAULT_TIMEOUT_MS = 5000;
const MIN_INTERVAL_MS = 1000;

export class ExternalServiceError extends Error {
    readonly code = 'EXTERNAL_SERVICE_ERROR' as const;
    readonly status: 502 | 503;
    readonly service: string;

    constructor(status: 502 | 503, message: string, service = 'geocoder') {
        super(message);
        this.name = 'ExternalServiceError';
        this.status = status;
        this.service = service;
    }
}

export interface GeocodeResult {
    lat: number;
    lon: number;
    displayName: string;
}

const env = (name: string) => process.env[name]?.trim() || undefined;

const timeoutMs = () => {
    const n = Number(env('EXTERNAL_SERVICE_TIMEOUT_MS'));
    return Number.isInteger(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
};

const baseUrl = () => (env('NOMINATIM_BASE_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');

/* ---------- Espaciado de llamadas (1 req/s) ---------- */

let nextSlot = 0;

const waitForSlot = async () => {
    const now = Date.now();
    const start = Math.max(now, nextSlot);
    nextSlot = start + MIN_INTERVAL_MS;
    if (start > now) await new Promise((r) => setTimeout(r, start - now));
};

/* ---------- Mapeo de la respuesta (nunca se reenvía cruda) ---------- */

const toNumber = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN);

const mapResponse = (body: unknown): GeocodeResult | null => {
    if (!Array.isArray(body)) throw new ExternalServiceError(502, 'Respuesta inválida del servicio de geocodificación');
    if (body.length === 0) return null;

    const first = body[0] as Record<string, unknown> | null;
    const lat = toNumber(first?.lat);
    const lon = toNumber(first?.lon);
    const displayName = first?.display_name;

    if (
        !Number.isFinite(lat) || lat < -90 || lat > 90 ||
        !Number.isFinite(lon) || lon < -180 || lon > 180 ||
        typeof displayName !== 'string' || !displayName.trim()
    ) {
        throw new ExternalServiceError(502, 'Respuesta inválida del servicio de geocodificación');
    }

    return { lat, lon, displayName: displayName.trim().slice(0, 500) };
};

/* ---------- API pública ---------- */

export const geocode = async (query: string): Promise<GeocodeResult | null> => {
    const q = String(query ?? '').trim();
    if (!q) return null;

    await waitForSlot();

    const url = new URL(`${baseUrl()}/search`);
    url.searchParams.set('q', q);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('limit', '1');
    url.searchParams.set('accept-language', 'es');

    const ms = timeoutMs();
    const started = performance.now();
    const duration = () => Math.round((performance.now() - started) * 100) / 100;
    // La query (dirección) no se loguea: solo su longitud
    const logBase = { service: 'nominatim', host: url.host, queryLength: q.length, timeoutMs: ms };

    let res: Response;
    try {
        res = await fetch(url, {
            headers: {
                'User-Agent': env('NOMINATIM_USER_AGENT') ?? DEFAULT_USER_AGENT,
                Accept: 'application/json'
            },
            signal: AbortSignal.timeout(ms)
        });
    } catch (err) {
        const timedOut = (err as Error)?.name === 'TimeoutError';
        log.warn(
            { ...logBase, durationMs: duration(), outcome: timedOut ? 'timeout' : 'network_error', errName: (err as Error)?.name },
            timedOut ? `Geocoder sin respuesta en ${ms} ms` : 'Geocoder inalcanzable'
        );
        throw new ExternalServiceError(503, 'El servicio de geocodificación no está disponible');
    }

    if (!res.ok) {
        const unavailable = res.status === 429 || res.status >= 500;
        log.warn({ ...logBase, durationMs: duration(), status: res.status, outcome: 'http_error' }, `Geocoder respondió ${res.status}`);
        res.body?.cancel().catch(() => undefined);
        throw new ExternalServiceError(
            unavailable ? 503 : 502,
            unavailable
                ? 'El servicio de geocodificación no está disponible'
                : 'Respuesta inválida del servicio de geocodificación'
        );
    }

    let result: GeocodeResult | null;
    try {
        result = mapResponse(await res.json());
    } catch (err) {
        const timedOut = (err as Error)?.name === 'TimeoutError';
        log.warn(
            { ...logBase, durationMs: duration(), status: res.status, outcome: timedOut ? 'timeout' : 'invalid_response' },
            timedOut ? `Geocoder sin respuesta en ${ms} ms` : 'Respuesta inválida del geocoder'
        );
        if (err instanceof ExternalServiceError) throw err;
        throw timedOut
            ? new ExternalServiceError(503, 'El servicio de geocodificación no está disponible')
            : new ExternalServiceError(502, 'Respuesta inválida del servicio de geocodificación');
    }

    log.info(
        { ...logBase, durationMs: duration(), status: res.status, outcome: result ? 'found' : 'no_results' },
        `Geocodificación ${result ? 'resuelta' : 'sin resultados'} en ${duration()} ms`
    );
    return result;
};
