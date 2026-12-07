import { Request, Response } from 'express';
import reviewModel from '../models/Review.model';
import { httpStatus } from '../constants/httpsNumbers';
import {
    REVIEW_POPULATE as POPULATE,
    createReview,
    updateReview,
    deleteReview,
    listReviews
} from '../services/reviews.service';

// Reglas de reseñas en services/reviews.service.ts (compartidas con las vistas HTML)

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

const notFound = (res: Response, message = 'Reseña no encontrada') => {
    res.status(httpStatus.NOT_FOUND).json({ error: { message } });
};

const serverError = (res: Response) => {
    res.status(httpStatus.SERVER_ERROR).json({ error: { message: 'Error interno' } });
};

const isCastError = (error: unknown) =>
    error instanceof Error && error.name === 'CastError';

// GET /reviews?proveedor=&servicio=  (público)
export const obtenerReviews = async (req: Request, res: Response) => {
    try {
        const filtro: Record<string, unknown> = { isDeleted: { $ne: true } };
        for (const campo of ['proveedor', 'servicio'] as const) {
            const valor = req.query[campo];
            if (typeof valor === 'string' && valor !== '') {
                if (!OBJECT_ID.test(valor)) {
                    res.status(httpStatus.REQUEST_ERROR).json({
                        error: { message: `El filtro ${campo} no es un ID valido` }
                    });
                    return;
                }
                filtro[campo] = valor;
            }
        }

        const reviews = await listReviews(filtro);
        res.status(httpStatus.SUCCESFUL).json(reviews);
    } catch {
        serverError(res);
    }
};

// GET /reviews/:id  (público)
export const obtenerReviewPorId = async (req: Request, res: Response) => {
    try {
        const review = await reviewModel
            .findOne({ _id: req.params.id, isDeleted: { $ne: true } })
            .populate(POPULATE);
        if (!review) return notFound(res);

        res.status(httpStatus.SUCCESFUL).json(review);
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        serverError(res);
    }
};

// POST /reviews  (cliente | admin)
export const crearReview = async (req: Request, res: Response) => {
    try {
        const { booking, calificacion, comentario } = req.body;
        const result = await createReview(req.user!, { booking, calificacion, comentario });

        if (!result.ok) {
            switch (result.reason) {
                case 'BOOKING_NOT_FOUND':
                    return notFound(res, 'Reserva no encontrada');
                case 'SERVICE_NOT_FOUND':
                    return notFound(res, 'Servicio de la reserva no encontrado');
                case 'ALREADY_REVIEWED':
                    res.status(httpStatus.CONFLICT).json({ error: { message: 'Esta reserva ya tiene una reseña' } });
                    return;
                case 'NOT_COMPLETED':
                    res.status(httpStatus.CONFLICT).json({
                        error: { message: 'Solo se pueden reseñar reservas completadas', estadoActual: result.estadoActual }
                    });
                    return;
            }
        }

        res.status(httpStatus.OBJECT_CREATED).json(result.review);
    } catch (error) {
        if (isCastError(error)) return notFound(res, 'Reserva no encontrada');
        serverError(res);
    }
};

// PUT /reviews/:id  (autor o admin)
export const actualizarReview = async (req: Request, res: Response) => {
    try {
        const review = await updateReview(String(req.params.id), req.user!, req.body);
        if (!review) return notFound(res);

        res.status(httpStatus.SUCCESFUL).json(review);
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        serverError(res);
    }
};

// DELETE /reviews/:id  (autor o admin; soft delete)
export const eliminarReview = async (req: Request, res: Response) => {
    try {
        const review = await deleteReview(String(req.params.id), req.user!);
        if (!review) return notFound(res);

        res.status(httpStatus.SUCCESFUL).json({ message: 'Reseña eliminada' });
    } catch (error) {
        if (isCastError(error)) return notFound(res);
        serverError(res);
    }
};
