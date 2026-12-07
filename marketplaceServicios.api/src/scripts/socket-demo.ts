import { config } from 'dotenv';
config({ quiet: true });

import { io, type Socket } from 'socket.io-client';
import { logger } from '../config/logger';

/*
 * Demo de Socket.IO sin frontend (usa la API REST real + los usuarios del seed).
 *
 *   1. npm run seed        (usuarios cliente/proveedor y el servicio "Reparación de fugas de agua")
 *   2. npm run dev         (en otra terminal)
 *   3. npm run socket:demo
 *
 * Qué hace:
 *   - Intenta conectar SIN token → muestra el connect_error UNAUTHORIZED.
 *   - Login (POST /api/auth/login) como proveedor y cliente; conecta un socket por cada uno.
 *   - Cliente: POST /api/bookings      → el proveedor recibe booking:created
 *   - Cliente: booking:join { id }     → ack { ok: true }
 *   - Proveedor: PUT estado=aceptada   → ambos reciben booking:updated (y se envía el correo)
 *   - Proveedor: PUT estado=completada → ambos reciben booking:updated
 *
 *   npm run socket:demo -- --listen   solo conecta y escucha (dispara acciones desde Postman/Swagger)
 *
 * Variables: SOCKET_DEMO_URL (por defecto http://localhost:<PORT|3000>).
 * Las contraseñas son las públicas del seed (README → Usuarios de prueba); los tokens no se imprimen.
 */

const log = logger.child({ module: 'socket-demo' });

const BASE_URL = (process.env.SOCKET_DEMO_URL ?? `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
const SEED_PASSWORD = 'Seed1234!';
const PROVEEDOR = 'proveedor@seed.example.com';
const CLIENTE = 'cliente@seed.example.com';
const SEED_SERVICE = 'Reparación de fugas de agua';
const LISTEN_ONLY = process.argv.includes('--listen');
const EVENT_TIMEOUT_MS = 5000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const api = async <T>(method: string, path: string, token?: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${BASE_URL}/api${path}`, {
        method,
        headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify((data as { error?: unknown }).error ?? data)}`);
    }
    return data as T;
};

const login = async (correo: string) =>
    (await api<{ token: string }>('POST', '/auth/login', undefined, { correo, password: SEED_PASSWORD })).token;

const connect = (label: string, token?: string) =>
    new Promise<Socket>((resolve, reject) => {
        const socket = io(BASE_URL, {
            transports: ['websocket'],
            reconnection: false,
            ...(token ? { auth: { token } } : {})
        });
        socket.on('connect', () => {
            log.info(`[${label}] conectado (room user:<id> automática)`);
            resolve(socket);
        });
        socket.on('connect_error', (err: Error & { data?: unknown }) => {
            socket.close();
            reject(Object.assign(new Error(`[${label}] connect_error ${err.message}`), { data: err.data }));
        });
        for (const event of ['booking:created', 'booking:updated'] as const) {
            socket.on(event, (payload: unknown) => log.info({ payload }, `[${label}] ← ${event}`));
        }
    });

// Espera un evento concreto en un socket (para que la demo sea determinista)
const waitFor = (socket: Socket, event: string, label: string) =>
    new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
            log.warn(`[${label}] no llegó ${event} en ${EVENT_TIMEOUT_MS} ms`);
            resolve();
        }, EVENT_TIMEOUT_MS);
        socket.once(event, () => {
            clearTimeout(timer);
            resolve();
        });
    });

const run = async () => {
    log.info({ url: BASE_URL }, 'Demo de Socket.IO');

    // 1) Sin token → rechazo
    try {
        await connect('anónimo');
    } catch (err) {
        log.info({ data: (err as { data?: unknown }).data }, `${(err as Error).message} (esperado)`);
    }

    // 2) Login + sockets
    const [tokenProveedor, tokenCliente] = await Promise.all([login(PROVEEDOR), login(CLIENTE)]);
    const proveedor = await connect('proveedor', tokenProveedor);
    const cliente = await connect('cliente', tokenCliente);

    if (LISTEN_ONLY) {
        log.info('Modo --listen: dispara acciones desde Postman/Swagger. Ctrl+C para salir.');
        return;
    }

    // 3) Cliente crea booking → proveedor recibe booking:created
    const servicios = await api<Array<{ _id: string; titulo: string }>>('GET', '/services');
    const servicio = servicios.find((s) => s.titulo === SEED_SERVICE);
    if (!servicio) throw new Error(`No existe "${SEED_SERVICE}": corre npm run seed`);

    const created = waitFor(proveedor, 'booking:created', 'proveedor');
    const booking = await api<{ _id: string }>('POST', '/bookings', tokenCliente, {
        servicio: servicio._id,
        descripcion: 'Creada por npm run socket:demo'
    });
    log.info({ bookingId: booking._id }, 'REST: POST /api/bookings → 201');
    await created;

    // 4) booking:join (opcional) con ack
    const ack = await cliente.timeout(EVENT_TIMEOUT_MS).emitWithAck('booking:join', { bookingId: booking._id });
    log.info({ ack }, '[cliente] booking:join');
    const ackAjeno = await cliente.timeout(EVENT_TIMEOUT_MS).emitWithAck('booking:join', { bookingId: 'no-es-un-id' });
    log.info({ ack: ackAjeno }, '[cliente] booking:join con id inválido (esperado ok:false)');

    // 5) Proveedor acepta y completa → ambos reciben booking:updated
    for (const estado of ['aceptada', 'completada'] as const) {
        const events = [waitFor(cliente, 'booking:updated', 'cliente'), waitFor(proveedor, 'booking:updated', 'proveedor')];
        await api('PUT', `/bookings/${booking._id}`, tokenProveedor, { estado });
        log.info(`REST: PUT /api/bookings/:id { estado: "${estado}" } → 200`);
        await Promise.all(events);
    }

    await sleep(200);
    proveedor.close();
    cliente.close();
    log.info('Demo terminada');
};

run().catch((err) => {
    log.error({ err: { message: (err as Error).message } }, 'La demo falló (¿servidor arriba? ¿npm run seed?)');
    process.exitCode = 1;
});
