import { Types } from 'mongoose';
import reviewModel from '../models/Review.model';
import bookingModel from '../models/Booking.model';
import servicioModel from '../models/offering.model';

/*
 * Reseñas: reglas compartidas por la API (/api/reviews) y las vistas HTML.
 *  - Reseña = calificación 1–5 + comentario sobre una booking COMPLETADA.
 *  - El cliente solo reseña sus propias bookings; el admin, cualquiera.
 *  - Una reseña viva por booking (índice único parcial en el modelo).
 *  - Editar / borrar: el autor o un admin.
 */

export const REVIEW_POPULATE = [
    { path: 'usuario', select: 'nombre apellido fotoPerfil' },
    {
        path: 'proveedor',
        select: 'usuario descripcion',
        populate: { path: 'usuario', select: 'nombre apellido' }
    },
    { path: 'servicio', select: 'titulo categoria' }
];

type SessionUser = { id: string; rol: 'cliente' | 'proveedor' | 'admin' };

export interface ReviewInput {
    booking: string;
    calificacion: number;
    comentario: string;
}

export type CreateReviewResult =
    | { ok: true; review: Awaited<ReturnType<typeof reviewModel.create>> }
    | { ok: false; reason: 'BOOKING_NOT_FOUND' | 'SERVICE_NOT_FOUND' | 'ALREADY_REVIEWED' }
    | { ok: false; reason: 'NOT_COMPLETED'; estadoActual: string };

const isDuplicate = (error: unknown) =>
    typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;

export const createReview = async (user: SessionUser, input: ReviewInput): Promise<CreateReviewResult> => {
    const filtro: Record<string, unknown> = { _id: input.booking, isDeleted: { $ne: true } };
    if (user.rol !== 'admin') filtro.usuario = user.id;

    const booking = await bookingModel.findOne(filtro);
    if (!booking) return { ok: false, reason: 'BOOKING_NOT_FOUND' };

    if (booking.estado !== 'completada') {
        return { ok: false, reason: 'NOT_COMPLETED', estadoActual: String(booking.estado) };
    }

    if (await reviewModel.exists({ booking: booking._id, isDeleted: false })) {
        return { ok: false, reason: 'ALREADY_REVIEWED' };
    }

    // El proveedor se toma del servicio aunque el servicio se haya borrado después
    const servicio = await servicioModel.findById(booking.servicio).select('proveedor');
    if (!servicio) return { ok: false, reason: 'SERVICE_NOT_FOUND' };

    try {
        const review = await reviewModel.create({
            booking: booking._id,
            usuario: booking.usuario, // autor = quien hizo la reserva
            proveedor: servicio.proveedor,
            servicio: servicio._id,
            calificacion: input.calificacion,
            comentario: input.comentario
        });
        return { ok: true, review: await review.populate(REVIEW_POPULATE) };
    } catch (error) {
        if (isDuplicate(error)) return { ok: false, reason: 'ALREADY_REVIEWED' };
        throw error;
    }
};

// Autor o admin
const filtroAutorOAdmin = (reviewId: string, user: SessionUser) => {
    const filtro: Record<string, unknown> = { _id: reviewId, isDeleted: { $ne: true } };
    if (user.rol !== 'admin') filtro.usuario = user.id;
    return filtro;
};

export const findReviewForEdit = (reviewId: string, user: SessionUser) =>
    reviewModel.findOne(filtroAutorOAdmin(reviewId, user)).populate(REVIEW_POPULATE);

// null si no existe o no es del usuario (→ 404)
export const updateReview = (
    reviewId: string,
    user: SessionUser,
    cambios: { calificacion?: number | undefined; comentario?: string | undefined }
) => {
    const set: Record<string, unknown> = {};
    if (cambios.calificacion !== undefined) set.calificacion = cambios.calificacion;
    if (cambios.comentario !== undefined) set.comentario = cambios.comentario;

    return reviewModel
        .findOneAndUpdate(filtroAutorOAdmin(reviewId, user), set, { new: true, runValidators: true })
        .populate(REVIEW_POPULATE);
};

// Soft delete; null si no existe o no es del usuario
export const deleteReview = (reviewId: string, user: SessionUser) =>
    reviewModel.findOneAndUpdate(filtroAutorOAdmin(reviewId, user), { isDeleted: true }, { new: true });

// filtro por servicio / proveedor / usuario / booking (ids); siempre excluye las borradas
export const listReviews = (filtro: Record<string, unknown> = {}) =>
    reviewModel
        .find({ ...filtro, isDeleted: { $ne: true } } as Record<string, unknown>)
        .populate(REVIEW_POPULATE)
        .sort({ createdAt: -1 });

/* ---------- Calificación promedio ---------- */

export interface RatingSummary {
    promedio: number; // redondeado a 1 decimal
    total: number;
}

const toObjectIds = (ids: unknown[]) =>
    ids.map((id) => String(id)).filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id));

/*
 * Promedio y número de reseñas por servicio o por proveedor.
 * Devuelve un Map id → resumen (los ids sin reseñas no aparecen).
 */
export const ratingSummaries = async (campo: 'servicio' | 'proveedor', ids: unknown[]) => {
    const resultado = new Map<string, RatingSummary>();
    const objectIds = toObjectIds(ids);
    if (objectIds.length === 0) return resultado;

    const filas = await reviewModel.aggregate<{ _id: Types.ObjectId; promedio: number; total: number }>([
        { $match: { [campo]: { $in: objectIds }, isDeleted: { $ne: true } } },
        { $group: { _id: `$${campo}`, promedio: { $avg: '$calificacion' }, total: { $sum: 1 } } }
    ]);

    for (const fila of filas) {
        resultado.set(String(fila._id), { promedio: Math.round(fila.promedio * 10) / 10, total: fila.total });
    }
    return resultado;
};

export const ratingSummary = async (campo: 'servicio' | 'proveedor', id: unknown): Promise<RatingSummary | null> =>
    (await ratingSummaries(campo, [id])).get(String(id)) ?? null;
