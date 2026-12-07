import { Request, Response } from 'express';
import bookingModel from '../models/Booking.model';
import { httpStatus } from '../constants/httpsNumbers';
import {
    BOOKING_POPULATE as POPULATE,
    SERVICIO_NO_DISPONIBLE,
    createBooking,
    listBookingsFor,
    loadBookingWithAccess,
    updateBooking
} from '../services/bookings.service';

// Las reglas (máquina de estados, quién edita qué) viven en services/bookings.service.ts:
// las comparten esta API y las vistas HTML.

const notFound = (res: Response) => {
    res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Reserva no encontrada' } });
};

const serverError = (res: Response) => {
    res.status(httpStatus.SERVER_ERROR).json({ error: { message: 'Error interno' } });
};

const isCastError = (error: unknown) =>
    error instanceof Error && error.name === 'CastError';

// Carga la booking + relación del usuario (null → 404). Vive en el service: la comparte Socket.IO (booking:join)
const cargarConAcceso = loadBookingWithAccess;

// POST /bookings  (cliente | admin)
export const crearBooking = async (req: Request, res: Response) => {
    try {
        // el dueño siempre sale del token
        const booking = await createBooking(req.user!.id, req.body);
        res.status(httpStatus.OBJECT_CREATED).json(booking);
    } catch (error) {
        if (isCastError(error) || (error instanceof Error && error.message === SERVICIO_NO_DISPONIBLE)) {
            res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Servicio no encontrado' } });
            return;
        }
        serverError(res);
    }
};

// GET /bookings
export const obtenerBookings = async (req: Request, res: Response) => {
    try {
        res.status(httpStatus.SUCCESFUL).json(await listBookingsFor(req.user!));
    } catch {
        serverError(res);
    }
};

// GET /bookings/:id
export const obtenerBookingPorId = async (req: Request, res: Response) => {
    try {
        const acceso = await cargarConAcceso(String(req.params.id), req.user!);
        if (!acceso) return notFound(res);

        const populated = await acceso.booking.populate(POPULATE);
        res.status(httpStatus.SUCCESFUL).json(populated);
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        serverError(res);
    }
};

// PUT /bookings/:id
export const actualizarBooking = async (req: Request, res: Response) => {
    try {
        const result = await updateBooking(String(req.params.id), req.user!, req.body);

        if (!result.ok) {
            if (result.reason === 'NOT_FOUND') return notFound(res);
            if (result.reason === 'DETAIL_LOCKED') {
                res.status(httpStatus.CONFLICT).json({
                    error: {
                        message: 'Solo el cliente puede modificar los detalles y solo mientras la reserva está pendiente'
                    }
                });
                return;
            }
            res.status(httpStatus.CONFLICT).json({
                error: {
                    message: `Transición no permitida: ${result.estadoActual} → ${result.estadoNuevo}`,
                    estadoActual: result.estadoActual,
                    permitidas: result.permitidas
                }
            });
            return;
        }

        res.status(httpStatus.SUCCESFUL).json(result.booking);
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        if (error instanceof Error && error.name === 'ValidationError') {
            res.status(httpStatus.REQUEST_ERROR).json({ error: { message: error.message } });
            return;
        }
        serverError(res);
    }
};

// DELETE /bookings/:id  (cliente dueño o admin; soft delete)
export const eliminarBooking = async (req: Request, res: Response) => {
    try {
        const { id, rol } = req.user!;
        const filtro: Record<string, unknown> = { _id: req.params.id, isDeleted: { $ne: true } };
        if (rol !== 'admin') filtro.usuario = id;

        const booking = await bookingModel.findOneAndUpdate(filtro, { isDeleted: true }, { new: true });
        if (!booking) return notFound(res);

        res.status(httpStatus.SUCCESFUL).json({ message: 'Reserva eliminada' });
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        serverError(res);
    }
};
