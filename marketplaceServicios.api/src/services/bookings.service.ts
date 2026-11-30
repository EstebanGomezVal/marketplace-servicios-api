import bookingModel from '../models/Booking.model';
import servicioModel from '../models/offering.model';
import proveedorModel from '../models/Proveedor.model';
import { bookingStatusEmail, EstadoNotificable, sendMailInBackground } from './mail.service';
import { moduleLogger } from '../config/logger';
import { emitToRooms, userRoom, bookingRoom } from '../realtime/io';

const log = moduleLogger('bookings');

/*
 * Lógica de bookings compartida por la API (/api/bookings) y las vistas HTML
 * (/servicios/:id/solicitar, /mis-solicitudes).
 */

export const BOOKING_POPULATE = [
    { path: 'servicio', select: 'titulo precio categoria' },
    { path: 'usuario', select: 'nombre apellido correo' }
];

export const SERVICIO_NO_DISPONIBLE = 'SERVICIO_NO_DISPONIBLE';

type SessionUser = { id: string; rol: 'cliente' | 'proveedor' | 'admin' };

export interface CreateBookingData {
    servicio: string;
    descripcion?: string | undefined;
    direccion?: string | undefined;
    fechaProgramada?: Date | undefined;
}

/*
 * Relación del usuario con una booking (no confundir con su rol global):
 *  - cliente:   es quien la creó (booking.usuario)
 *  - proveedor: es el dueño del servicio reservado
 *  - admin:     rol admin
 */
export type Actor = 'cliente' | 'proveedor' | 'admin';

/*
 * Carga la booking y calcula qué es el usuario respecto a ella.
 * null si no existe, está borrada o el usuario no tiene relación (→ 404, no se revela).
 * La usan la API REST (/api/bookings/:id) y Socket.IO (booking:join).
 */
export const loadBookingWithAccess = async (bookingId: string, user: SessionUser) => {
    const booking = await bookingModel.findOne({ _id: bookingId, isDeleted: { $ne: true } });
    if (!booking) return null;

    const actores = new Set<Actor>();
    if (user.rol === 'admin') actores.add('admin');
    if (String(booking.usuario) === user.id) actores.add('cliente');

    const servicio = await servicioModel.findById(booking.servicio).select('proveedor');
    if (servicio) {
        const proveedor = await proveedorModel.findById(servicio.proveedor).select('usuario');
        if (proveedor && String(proveedor.usuario) === user.id) actores.add('proveedor');
    }

    if (actores.size === 0) return null;
    return { booking, actores };
};

/* ---------- Eventos en tiempo real (después de guardar en DB) ---------- */

const refId = (v: unknown) => String((v as { _id?: unknown } | null)?._id ?? v);

// Usuario dueño del servicio (proveedor.usuario), o null si ya no existe
const providerUserIdForService = async (servicioId: string) => {
    const servicio = await servicioModel.findById(servicioId).select('proveedor');
    if (!servicio) return null;
    const proveedor = await proveedorModel.findById(servicio.proveedor).select('usuario');
    return proveedor ? String(proveedor.usuario) : null;
};

// No bloquea ni lanza: un fallo de realtime no cambia la respuesta REST
const inBackground = (label: string, task: () => Promise<void>) => {
    task().catch((err) => log.warn({ err }, `No se pudo emitir ${label}`));
};

const emitBookingCreated = (booking: { _id: unknown; servicio: unknown; estado?: string | null; createdAt?: Date }) => {
    inBackground('booking:created', async () => {
        const serviceId = refId(booking.servicio);
        const providerUserId = await providerUserIdForService(serviceId);
        if (!providerUserId) return;
        emitToRooms([userRoom(providerUserId)], 'booking:created', {
            bookingId: String(booking._id),
            status: booking.estado ?? 'pendiente',
            serviceId,
            at: (booking.createdAt ?? new Date()).toISOString()
        });
    });
};

const emitBookingUpdated = (
    booking: { _id: unknown; servicio: unknown; usuario: unknown; estado?: string | null; updatedAt?: Date },
    previousStatus: string
) => {
    inBackground('booking:updated', async () => {
        const serviceId = refId(booking.servicio);
        const bookingId = String(booking._id);
        const providerUserId = await providerUserIdForService(serviceId);
        emitToRooms(
            [userRoom(refId(booking.usuario)), providerUserId ? userRoom(providerUserId) : '', bookingRoom(bookingId)],
            'booking:updated',
            {
                bookingId,
                status: String(booking.estado),
                previousStatus,
                serviceId,
                at: (booking.updatedAt ?? new Date()).toISOString()
            }
        );
    });
};

// IDs de los servicios del proveedor (vacío si no tiene perfil)
export const serviciosDelProveedor = async (userId: string) => {
    const perfil = await proveedorModel
        .findOne({ usuario: userId, isDeleted: { $ne: true } })
        .select('_id');
    if (!perfil) return [];

    const servicios = await servicioModel.find({ proveedor: perfil._id }).select('_id');
    return servicios.map((s) => s._id);
};

/*
 * Crea una booking en estado "pendiente" para `userId`.
 * Lanza Error(SERVICIO_NO_DISPONIBLE) si el servicio no existe, está borrado o inactivo.
 */
export const createBooking = async (userId: string, data: CreateBookingData) => {
    const { servicio: servicioId, descripcion, direccion, fechaProgramada } = data;
    // Solo los campos presentes (exactOptionalPropertyTypes no admite undefined explícito)
    const detalle = {
        ...(descripcion !== undefined ? { descripcion } : {}),
        ...(direccion !== undefined ? { direccion } : {}),
        ...(fechaProgramada !== undefined ? { fechaProgramada } : {})
    };

    const servicio = await servicioModel.findOne({
        _id: servicioId,
        isDeleted: { $ne: true },
        activo: { $ne: false }
    });
    if (!servicio) throw new Error(SERVICIO_NO_DISPONIBLE);

    const booking = await bookingModel.create({
        ...detalle,
        servicio: servicio._id,
        usuario: userId, // el dueño siempre sale de la sesión
        estado: 'pendiente'
    });

    // Ya está guardada: avisar al proveedor dueño del servicio
    emitBookingCreated(booking);

    return booking.populate(BOOKING_POPULATE);
};

/*
 * Se llama DESPUÉS de booking.save().
 *  - Socket.IO: booking:updated en cualquier cambio de estado (aceptada, rechazada, completada, cancelada)
 *    a user:<cliente>, user:<usuario del proveedor> y booking:<id>.
 *  - Correo: avisa al cliente cuando su booking pasa a "aceptada" o "completada".
 * Espera la booking ya populada (BOOKING_POPULATE): el destinatario sale de booking.usuario.correo.
 * No lanza ni espera el envío: un fallo de correo o de socket no cambia la respuesta del API (solo log warn).
 */
const ESTADOS_NOTIFICABLES = new Set<string>(['aceptada', 'completada']);

export const notifyBookingStatusChange = (booking: unknown, estadoAnterior: string) => {
    try {
        const changed = booking as { _id: unknown; servicio: unknown; usuario: unknown; estado?: string | null; updatedAt?: Date };
        if (changed?.estado && changed.estado !== estadoAnterior) {
            emitBookingUpdated(changed, estadoAnterior);
        }
    } catch (error) {
        log.warn({ err: error }, 'No se pudo preparar el evento de cambio de estado');
    }

    try {
        const b = booking as {
            estado?: string;
            fechaProgramada?: Date;
            direccion?: string;
            usuario?: { correo?: string; nombre?: string } | null;
            servicio?: { titulo?: string } | null;
        };

        if (!b.estado || b.estado === estadoAnterior || !ESTADOS_NOTIFICABLES.has(b.estado)) return;

        const correo = b.usuario?.correo;
        if (!correo) {
            log.warn({ estado: b.estado }, 'Booking sin correo de cliente; no se notifica el cambio de estado');
            return;
        }

        sendMailInBackground(bookingStatusEmail(correo, b.estado as EstadoNotificable, {
            nombre: b.usuario?.nombre ?? '',
            servicio: b.servicio?.titulo ?? 'tu servicio',
            fechaProgramada: b.fechaProgramada,
            direccion: b.direccion
        }));
    } catch (error) {
        log.warn({ err: error }, 'No se pudo preparar el aviso de cambio de estado');
    }
};

// cliente: las suyas · proveedor: las de sus servicios · admin: todas
export const listBookingsFor = async (user: SessionUser) => {
    const filtro: Record<string, unknown> = { isDeleted: { $ne: true } };

    if (user.rol === 'cliente') {
        filtro.usuario = user.id;
    } else if (user.rol === 'proveedor') {
        filtro.servicio = { $in: await serviciosDelProveedor(user.id) };
    }

    return bookingModel.find(filtro).populate(BOOKING_POPULATE).sort({ createdAt: -1 });
};
