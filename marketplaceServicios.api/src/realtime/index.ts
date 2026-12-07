import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { Types } from 'mongoose';
import { extractToken, resolveUserFromToken } from '../middleware/auth.middleware';
import { loadBookingWithAccess } from '../services/bookings.service';
import { moduleLogger } from '../config/logger';
import { corsOptions, isTrustedRequestOrigin } from '../config/runtime';
import {
    setIo,
    userRoom,
    bookingRoom,
    type ClientToServerEvents,
    type ServerToClientEvents,
    type JoinAck
} from './io';

/*
 * Socket.IO: único lugar donde se crea el Server.
 *
 * Auth (handshake), en este orden:
 *   1. socket.auth.token  (io(url, { auth: { token } }))
 *   2. Authorization: Bearer <token>
 *   3. cookie "token" (la que pone el login)
 * Se valida con resolveUserFromToken, la misma función que usa requireAuth.
 * Si falla → connect_error con message "UNAUTHORIZED" y data { code: "UNAUTHORIZED", message }.
 *
 * Al conectar, el socket entra a la room user:<id>.
 * Evento opcional booking:join { bookingId } → room booking:<id> si es cliente dueño,
 * proveedor del servicio o admin (misma regla que GET /api/bookings/:id).
 */

const log = moduleLogger('realtime');

interface SocketData {
    user: { id: string; rol: 'cliente' | 'proveedor' | 'admin' };
}

const cookieValue = (header: string | undefined, name: string) => {
    if (!header) return undefined;
    for (const part of header.split(';')) {
        const eq = part.indexOf('=');
        if (eq !== -1 && part.slice(0, eq).trim() === name) {
            try {
                return decodeURIComponent(part.slice(eq + 1).trim());
            } catch {
                return undefined;
            }
        }
    }
    return undefined;
};

// Token del handshake por socket, solo en memoria del proceso (nunca en socket.data ni en logs)
const tokens = new Map<string, string>();

const unauthorized = (message: string) =>
    Object.assign(new Error('UNAUTHORIZED'), { data: { code: 'UNAUTHORIZED', message } });

export const initRealtime = (httpServer: HttpServer) => {
    const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
        // Mismos orígenes que el API REST (CORS_ORIGINS, con credenciales)
        cors: corsOptions,
        // CORS no aplica al upgrade a WebSocket: se valida el Origin aquí para que otro sitio
        // no pueda abrir un socket con la cookie del usuario. Sin Origin (Node, Postman) → permitido.
        allowRequest: (req, callback) => {
            const host = req.headers.host;
            const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim()
                || ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
            const ok = isTrustedRequestOrigin(req.headers.origin, host ? `${proto}://${host}` : undefined);
            if (!ok) log.warn({ origin: req.headers.origin }, 'Socket rechazado: origen no permitido');
            callback(ok ? null : 'ORIGIN_NOT_ALLOWED', ok);
        }
    });

    io.use(async (socket, next) => {
        try {
            const { auth, headers } = socket.handshake;
            const authToken = typeof auth?.token === 'string' ? auth.token.replace(/^Bearer\s+/i, '').trim() : undefined;
            const token = authToken || extractToken(headers.authorization, cookieValue(headers.cookie, 'token'));

            const result = await resolveUserFromToken(token);
            if (!result.ok) {
                log.warn({ reason: result.message }, 'Conexión de socket rechazada');
                return next(unauthorized(result.message));
            }
            socket.data.user = result.user;
            tokens.set(socket.id, token as string);
            next();
        } catch (err) {
            log.error({ err }, 'Error validando el socket');
            next(unauthorized('Error de autenticación'));
        }
    });

    io.on('connection', (socket) => {
        const { user } = socket.data;
        socket.join(userRoom(user.id));
        log.debug({ socketId: socket.id, userId: user.id }, 'Socket conectado');
        socket.on('disconnect', () => tokens.delete(socket.id));

        socket.on('booking:join', async (payload, ack) => {
            const reply = (res: JoinAck) => {
                if (typeof ack === 'function') ack(res);
            };
            const bookingId = payload?.bookingId;
            if (typeof bookingId !== 'string' || !Types.ObjectId.isValid(bookingId) || bookingId.length !== 24) {
                return reply({ ok: false, code: 'INVALID_PAYLOAD' });
            }
            try {
                // Revalida el token del handshake: pudo expirar o el usuario pudo eliminarse después de conectar
                const current = await resolveUserFromToken(tokens.get(socket.id));
                if (!current.ok) return reply({ ok: false, code: 'UNAUTHORIZED' });

                const acceso = await loadBookingWithAccess(bookingId, current.user);
                if (!acceso) return reply({ ok: false, code: 'NOT_FOUND' });
                await socket.join(bookingRoom(bookingId));
                reply({ ok: true });
            } catch (err) {
                log.warn({ err }, 'booking:join falló');
                reply({ ok: false, code: 'INTERNAL_ERROR' });
            }
        });
    });

    setIo(io);
    log.info('Socket.IO listo');
    return io;
};
