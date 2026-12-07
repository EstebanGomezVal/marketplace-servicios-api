import type { CookieOptions, Request } from 'express';

/*
 * Ajustes de despliegue (no de negocio): CORS, cookies, proxy y URLs públicas.
 * Se leen del entorno al importar el módulo (dotenv ya corrió en index.ts).
 *
 *  CORS_ORIGINS   Orígenes (scheme://host[:port]) de clientes en OTRO dominio, separados por comas.
 *                 Nunca "*": se usan cookies (credentials: true). Vacío → en desarrollo se aceptan
 *                 http://localhost:* y http://127.0.0.1:*; en producción solo el mismo origen.
 *  COOKIE_SECURE  Cookie solo por HTTPS. Por defecto true en producción.
 *  COOKIE_SAMESITE lax | strict | none. Por defecto none en producción (cliente en otro dominio),
 *                 lax en desarrollo. none obliga a Secure.
 *  TRUST_PROXY    app.set('trust proxy'): "true", número de saltos ("1") o lista de IPs/subredes.
 *
 *  API_PUBLIC_URL URL pública de esta API (Swagger, callback de Google). Ej.: https://api.ejemplo.com
 *  APP_URL        URL pública de las vistas Handlebars (mismo servidor). Por defecto = API_PUBLIC_URL.
 *  FRONTEND_URL   Cliente externo (opcional). Si existe, los enlaces de correo y los redirects
 *                 de Google van ahí; si no, a APP_URL.
 *  Solo en desarrollo se cae a http://localhost:<PORT> cuando faltan.
 */

export const isProduction = process.env.NODE_ENV === 'production';

const parseBool = (value: string | undefined) => {
    const v = value?.trim().toLowerCase();
    if (v === 'true' || v === '1') return true;
    if (v === 'false' || v === '0') return false;
    return undefined;
};

const trimSlash = (url: string) => url.replace(/\/+$/, '');

const toOrigin = (url: string) => {
    try {
        return new URL(url).origin;
    } catch {
        return undefined;
    }
};

const envUrl = (name: string) => {
    const raw = process.env[name]?.trim();
    return raw ? trimSlash(raw) : undefined;
};

/* ---------- URLs públicas ---------- */

const localUrl = () => `http://localhost:${Number(process.env.PORT) || 3000}`;

// URL pública de la API (sin /api al final)
export const apiPublicUrl = () => envUrl('API_PUBLIC_URL') ?? envUrl('APP_URL') ?? localUrl();

// URL pública de las vistas del propio servidor
export const appUrl = () => envUrl('APP_URL') ?? envUrl('API_PUBLIC_URL') ?? localUrl();

// Adónde mandar al usuario (enlaces de correo, redirects tras OAuth)
export const frontendUrl = () => envUrl('FRONTEND_URL') ?? appUrl();

// URL absoluta en el cliente: frontendUrl() + path ("/servicios", "/login?error=google")
export const frontendLink = (path: string) => `${frontendUrl()}${path.startsWith('/') ? path : `/${path}`}`;

// Variables que en producción no deberían faltar (se avisa al arrancar, no se detiene)
export const missingProductionUrls = () => {
    if (!isProduction) return [];
    const missing: string[] = [];
    if (!envUrl('API_PUBLIC_URL')) missing.push('API_PUBLIC_URL');
    if (!envUrl('APP_URL') && !envUrl('FRONTEND_URL')) missing.push('APP_URL o FRONTEND_URL');
    return missing;
};

/* ---------- Proxy ---------- */

export const trustProxySetting = (): boolean | number | string => {
    const raw = process.env.TRUST_PROXY?.trim();
    if (!raw) return false;
    const asBool = parseBool(raw);
    if (asBool !== undefined) return asBool;
    if (/^\d+$/.test(raw)) return Number(raw);
    return raw;
};

/* ---------- Cookies ---------- */

const parseSameSite = (value: string | undefined): 'lax' | 'strict' | 'none' | undefined => {
    const v = value?.trim().toLowerCase();
    return v === 'lax' || v === 'strict' || v === 'none' ? v : undefined;
};

export const cookieSameSite = parseSameSite(process.env.COOKIE_SAMESITE) ?? (isProduction ? 'none' : 'lax');

// SameSite=None sin Secure lo rechazan los navegadores: se fuerza
export const secureCookies = cookieSameSite === 'none' ? true : (parseBool(process.env.COOKIE_SECURE) ?? isProduction);

// Atributos de la cookie "token". clearCookie necesita los mismos (salvo maxAge) para borrarla.
export const tokenCookieBase: CookieOptions = {
    httpOnly: true,
    sameSite: cookieSameSite,
    secure: secureCookies,
    path: '/'
};

/* ---------- CORS ---------- */

export const corsOrigins: string[] = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o && o !== '*')
    .map((o) => toOrigin(o))
    .filter((o): o is string => Boolean(o));

const DEV_LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// Origen permitido para peticiones con credenciales desde otro dominio
export const isAllowedOrigin = (origin: string) => {
    if (corsOrigins.includes(origin)) return true;
    if (!isProduction && corsOrigins.length === 0) return DEV_LOCAL_ORIGIN.test(origin);
    return false;
};

// Opciones compartidas por cors() (Express) y Socket.IO
export const corsOptions = {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
        // Sin Origin: misma página, curl, Postman, server-to-server → no aplica CORS
        if (!origin) return callback(null, true);
        callback(null, isAllowedOrigin(origin));
    },
    credentials: true,
    exposedHeaders: ['X-Request-Id']
};

/* ---------- Origen de la petición (CSRF / WebSocket) ---------- */

// Orígenes propios del servidor (vistas y API públicas)
const ownOrigins = () => [apiPublicUrl(), appUrl()].map(toOrigin).filter((o): o is string => Boolean(o));

/*
 * ¿Viene de un origen confiable? Se usa para métodos que modifican (POST/PUT/PATCH/DELETE)
 * y para el handshake de Socket.IO. Con SameSite=None el navegador manda la cookie desde
 * cualquier sitio, así que hay que comprobar el Origin.
 * Sin Origin ni Referer → se permite (clientes no-navegador; los navegadores sí lo envían).
 */
export const isTrustedRequestOrigin = (originHeader: string | undefined, sameHostOrigin?: string) => {
    if (!originHeader || originHeader === 'null') return !originHeader;
    const origin = toOrigin(originHeader);
    if (!origin) return false;
    if (origin === sameHostOrigin) return true;
    if (ownOrigins().includes(origin)) return true;
    return isAllowedOrigin(origin);
};

export const requestOrigin = (req: Request) => req.get('origin') ?? (req.get('referer') ? toOrigin(req.get('referer') as string) : undefined);

export const sameHostOrigin = (req: Request) => `${req.protocol}://${req.get('host')}`;
