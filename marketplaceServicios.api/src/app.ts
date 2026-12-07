import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import { engine } from 'express-handlebars';
import routes from './routes';
import viewRoutes from './routes/views.routes';
import { notFound, errorHandler } from './middleware/error.middleware';
import { requestLogger } from './middleware/request-logger.middleware';
import { moduleLogger } from './config/logger';
import swaggerUi from 'swagger-ui-express';
import { openapiSpec } from './docs/openapi';
import { connection } from 'mongoose';
import {
    trustProxySetting,
    corsOptions,
    isTrustedRequestOrigin,
    requestOrigin,
    sameHostOrigin
} from './config/runtime';

const viewErrorLog = moduleLogger('error');

const app = express();

// Detrás de un proxy (TRUST_PROXY): req.secure, req.ip y req.protocol salen del X-Forwarded-*
app.set('trust proxy', trustProxySetting());
app.disable('x-powered-by');

const viewsDir = path.join(__dirname, '..', 'views');

app.engine('handlebars', engine({
    defaultLayout: 'main',
    partialsDir: path.join(viewsDir, 'partials'),
    helpers: {
        eq: (a: unknown, b: unknown) => String(a) === String(b),
        ne: (a: unknown, b: unknown) => String(a) !== String(b),
        and: (...args: unknown[]) => args.slice(0, -1).every(Boolean),
        or: (...args: unknown[]) => args.slice(0, -1).some(Boolean),
        not: (a: unknown) => !a,
        // Solo URLs http(s): evita javascript:/data: en href/src con datos que vienen de la base
        safeUrl: (u: unknown) => (typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : ''),
        includes: (list: unknown, value: unknown) =>
            Array.isArray(list) && list.map(String).includes(String(value)),
        // ★★★★☆ para una calificación (redondea al entero más cercano)
        stars: (n: unknown) => {
            const v = Math.max(0, Math.min(5, Math.round(Number(n) || 0)));
            return '★'.repeat(v) + '☆'.repeat(5 - v);
        },
        dinero: (n: unknown) =>
            Number.isFinite(Number(n))
                ? Number(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2 })
                : '',
        kb: (bytes: unknown) => `${Math.max(1, Math.round((Number(bytes) || 0) / 1024))} KB`,
        join: (list: unknown, sep: unknown) => (Array.isArray(list) ? list.join(typeof sep === 'string' ? sep : ', ') : ''),
        // Valor para <input type="datetime-local"> en hora local del servidor
        inputFecha: (d: unknown) => {
            if (!d) return '';
            const date = new Date(d as string);
            if (Number.isNaN(date.getTime())) return '';
            const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
            return local.toISOString().slice(0, 16);
        },
        fechaCorta: (d: unknown) => {
            if (!d) return '';
            const date = new Date(d as string);
            return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('es-MX', { dateStyle: 'medium' });
        },
        fecha: (d: unknown) => {
            if (!d) return '';
            const date = new Date(d as string);
            return Number.isNaN(date.getTime())
                ? ''
                : date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
        }
    }
}));
app.set('view engine', 'handlebars');
app.set('views', viewsDir);

// Health checks para Docker / Render / CI.
// Van antes del logger para no llenar los logs con un ping cada pocos segundos.
//  - /health        liveness: el proceso responde (no mira dependencias).
//  - /health/ready  readiness: 200 solo si MongoDB está conectado; 503 si no
//                   (Render no manda tráfico a la nueva versión hasta que dé 200).
app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
});

app.get('/health/ready', (_req: Request, res: Response) => {
    const dbUp = connection.readyState === 1;
    res.status(dbUp ? 200 : 503).json({
        status: dbUp ? 'ready' : 'not_ready',
        db: dbUp ? 'up' : 'down',
        uptime: Math.round(process.uptime())
    });
});

// Primero: request id + log de cada petición (mide también los middlewares siguientes)
app.use(requestLogger);

// CORS con credenciales: solo los orígenes de CORS_ORIGINS (nunca "*"). Ver config/runtime.ts
app.use(cors(corsOptions));

// Protección CSRF por origen: en producción la cookie es SameSite=None, así que el navegador la
// enviaría desde cualquier sitio. Los métodos que modifican solo se aceptan desde el propio
// servidor o desde CORS_ORIGINS. Sin Origin/Referer (curl, Postman, apps) se deja pasar.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
app.use((req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (isTrustedRequestOrigin(requestOrigin(req), sameHostOrigin(req))) return next();
    viewErrorLog.warn({ reqId: req.id, method: req.method, origin: req.get('origin') }, 'Petición rechazada: origen no permitido');
    res.status(403).json({ error: { message: 'Origen no permitido', code: 'ORIGIN_NOT_ALLOWED', requestId: req.id } });
});

app.use(express.json());
app.use(cookieParser());

// Documentación OpenAPI (antes de las vistas: si no, el 404 HTML se la come)
app.get('/docs/openapi.json', (_req: Request, res: Response) => {
    res.json(openapiSpec);
});
app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec, {
    customSiteTitle: 'Marketplace Servicios · API',
    swaggerOptions: { persistAuthorization: true }
}));

// API primero: así el middleware de sesión de las vistas no corre en /api/*
app.use('/api', routes);
app.use('/', viewRoutes);

// /api (y subrutas) siguen respondiendo JSON; todo lo demás es HTML
const isApiRequest = (req: Request) => /^\/api(\/|\?|$)/.test(req.originalUrl);

app.use((req: Request, res: Response, next: NextFunction) => {
    if (isApiRequest(req)) return next();
    res.status(404).render('errors/404', { title: 'Página no encontrada' });
});

app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (isApiRequest(req) || res.headersSent) return next(err);
    viewErrorLog.error({ err, reqId: req.id, method: req.method }, `Error no controlado en vista: ${(err as Error)?.message ?? err}`);
    res.status(500).render('errors/500', { title: 'Error' });
});

app.use(notFound);
app.use(errorHandler);

export default app;
