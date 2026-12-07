import type { Server } from 'socket.io';
import { moduleLogger } from '../config/logger';

/*
 * Instancia única de Socket.IO y helpers de emisión.
 * Los services importan SOLO este archivo (no realtime/index.ts) para evitar ciclos.
 * Si Socket.IO no se inicializó (seed, scripts, tests) emitir es un no-op.
 * Los eventos solo AVISAN: la fuente de verdad sigue siendo la API REST.
 */

const log = moduleLogger('realtime');

let io: Server | null = null;

export const setIo = (server: Server) => {
    io = server;
};

export const userRoom = (userId: string) => `user:${userId}`;
export const bookingRoom = (bookingId: string) => `booking:${bookingId}`;

/* ---------- Eventos servidor → cliente ---------- */

export interface BookingEventPayload {
    bookingId: string;
    status: string;
    serviceId: string;
    at: string; // ISO 8601
    previousStatus?: string; // solo booking:updated
}

export interface ServerToClientEvents {
    'booking:created': (payload: BookingEventPayload) => void;
    'booking:updated': (payload: BookingEventPayload) => void;
}

export type JoinAck = { ok: true } | { ok: false; code: 'INVALID_PAYLOAD' | 'NOT_FOUND' | 'UNAUTHORIZED' | 'INTERNAL_ERROR' };

export interface ClientToServerEvents {
    'booking:join': (payload: { bookingId?: unknown }, ack?: (res: JoinAck) => void) => void;
}

// Emite a varias rooms a la vez (un socket en varias rooms lo recibe una sola vez)
export const emitToRooms = <E extends keyof ServerToClientEvents>(
    rooms: string[],
    event: E,
    payload: Parameters<ServerToClientEvents[E]>[0]
) => {
    const targets = [...new Set(rooms.filter(Boolean))];
    if (!io || targets.length === 0) return;
    try {
        (io.to(targets) as unknown as { emit: (e: string, p: unknown) => void }).emit(event, payload);
        log.info({ event, bookingId: payload.bookingId, rooms: targets.length }, `Evento ${event} emitido`);
    } catch (err) {
        log.warn({ err, event }, 'No se pudo emitir el evento');
    }
};
