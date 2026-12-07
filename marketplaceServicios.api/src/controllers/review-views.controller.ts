import { Request, Response } from 'express';
import { updateReviewSchema } from '../schemas/Review.schema';
import { findReviewForEdit, updateReview, deleteReview } from '../services/reviews.service';
import { render404, conAviso, currentUser, str, validId, toFieldErrors } from './view-helpers';

/*
 * Editar / eliminar reseñas desde las vistas. Mismas reglas que /api/reviews:
 * solo el autor o un admin (a cualquier otro le responde 404, no revela que existe).
 * Crear una reseña está en views.controller (POST /solicitudes/:id/resena).
 */

// A dónde volver: el detalle del servicio reseñado, o "Mis solicitudes"
const volverDe = (review: { servicio?: unknown }, pedido: string) => {
    if (pedido === 'admin') return '/admin';
    const servicioId = (review.servicio as { _id?: unknown } | null)?._id;
    if (pedido === 'servicio' && servicioId) return `/servicios/${servicioId}`;
    return '/mis-solicitudes';
};

export const editReviewForm = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const review = await findReviewForEdit(id, currentUser(res));
    if (!review) return render404(res);

    const obj = review.toObject();
    res.render('reviews/edit', {
        title: 'Editar reseña',
        review: obj,
        volver: str(req.query.volver),
        values: { calificacion: String(obj.calificacion), comentario: obj.comentario }
    });
};

export const editReviewSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const actual = await findReviewForEdit(id, user);
    if (!actual) return render404(res);

    const values = { calificacion: str(req.body?.calificacion), comentario: str(req.body?.comentario) };
    const parsed = updateReviewSchema.safeParse(values);
    if (!parsed.success) {
        res.status(400).render('reviews/edit', {
            title: 'Editar reseña',
            review: actual.toObject(),
            volver: str(req.body?.volver),
            values,
            errors: toFieldErrors(parsed.error)
        });
        return;
    }

    const review = await updateReview(id, user, parsed.data);
    if (!review) return render404(res);
    res.redirect(conAviso(volverDe(review, str(req.body?.volver)), 'resena-actualizada'));
};

export const deleteReviewSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const actual = await findReviewForEdit(id, user);
    if (!actual) return render404(res);

    await deleteReview(id, user);
    res.redirect(conAviso(volverDe(actual, str(req.body?.volver)), 'resena-eliminada'));
};
