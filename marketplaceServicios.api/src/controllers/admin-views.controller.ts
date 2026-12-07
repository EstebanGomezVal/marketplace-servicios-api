import { Request, Response } from 'express';
import usuarioModel from '../models/Usuario.model';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import bookingModel, { ESTADOS_BOOKING } from '../models/Booking.model';
import reviewModel from '../models/Review.model';
import fileModel from '../models/File.model';
import { listReviews, ratingSummaries } from '../services/reviews.service';
import { conAviso, currentUser, render404, str, validId } from './view-helpers';

/*
 * /admin: panel del rol admin. Todo lo que hay en la base, en una página:
 *  - Resumen (conteos por colección y solicitudes por estado).
 *  - Usuarios: datos, verificación, rol (cambiable) y eliminar.
 *  - Proveedores, servicios (también inactivos) y reseñas (moderación).
 * Mismas reglas que /api/users (PATCH /:id/role, DELETE /:id).
 */

const ROLES = ['cliente', 'proveedor', 'admin'] as const;

export const adminView = async (req: Request, res: Response) => {
    const q = str(req.query.q).slice(0, 100).toLowerCase();

    const [usuarios, proveedores, servicios, reviews, porEstado, totales] = await Promise.all([
        usuarioModel.find({ isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean(),
        proveedorModel.find({ isDeleted: { $ne: true } }).populate('usuario', 'nombre apellido correo isDeleted').lean(),
        servicioModel
            .find({ isDeleted: { $ne: true } })
            .populate({ path: 'proveedor', select: 'usuario', populate: { path: 'usuario', select: 'nombre apellido' } })
            .sort({ createdAt: -1 })
            .lean(),
        listReviews({}),
        bookingModel.aggregate<{ _id: string; total: number }>([
            { $match: { isDeleted: { $ne: true } } },
            { $group: { _id: '$estado', total: { $sum: 1 } } }
        ]),
        Promise.all([
            bookingModel.countDocuments({ isDeleted: { $ne: true } }),
            reviewModel.countDocuments({ isDeleted: { $ne: true } }),
            fileModel.countDocuments({ isDeleted: { $ne: true } })
        ])
    ]);

    const filtrados = q
        ? usuarios.filter((u) => [u.nombre, u.apellido, u.correo, u.ciudad, u.rol].join(' ').toLowerCase().includes(q))
        : usuarios;

    const perfilPorUsuario = new Map(proveedores.map((p) => [String((p.usuario as unknown as { _id?: unknown } | null)?._id), String(p._id)]));
    const ratings = await ratingSummaries('proveedor', proveedores.map((p) => p._id));
    const estados = new Map(porEstado.map((e) => [e._id, e.total]));

    res.render('admin/index', {
        title: 'Administración',
        q,
        roles: ROLES,
        yo: currentUser(res).id,
        resumen: {
            usuarios: usuarios.length,
            clientes: usuarios.filter((u) => u.rol === 'cliente').length,
            proveedores: proveedores.length,
            admins: usuarios.filter((u) => u.rol === 'admin').length,
            sinVerificar: usuarios.filter((u) => !u.emailVerified).length,
            servicios: servicios.length,
            serviciosInactivos: servicios.filter((s) => s.activo === false).length,
            solicitudes: totales[0],
            resenas: totales[1],
            fotos: totales[2],
            estados: ESTADOS_BOOKING.map((e) => ({ estado: e, total: estados.get(e) ?? 0 }))
        },
        usuarios: filtrados.map((u) => ({ ...u, perfilProveedor: perfilPorUsuario.get(String(u._id)) ?? null })),
        proveedores: proveedores.map((p) => ({ ...p, rating: ratings.get(String(p._id)) ?? null })),
        servicios,
        reviews: reviews.map((r) => r.toObject())
    });
};

// POST /admin/usuarios/:id/rol
export const changeRoleSubmit = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const rol = str(req.body?.rol);
    if (!validId(id) || !(ROLES as readonly string[]).includes(rol)) return render404(res);
    if (id === currentUser(res).id) return res.redirect(conAviso('/admin', 'NO_SELF'));

    const usuario = await usuarioModel.findOneAndUpdate({ _id: id, isDeleted: { $ne: true } }, { rol }, { runValidators: true });
    res.redirect(conAviso('/admin', usuario ? 'rol-actualizado' : 'NOT_FOUND'));
};

// POST /admin/usuarios/:id/eliminar (soft delete; si es proveedor, también su perfil y servicios)
export const deleteUserSubmit = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);
    if (id === currentUser(res).id) return res.redirect(conAviso('/admin', 'NO_SELF'));

    const usuario = await usuarioModel.findOneAndUpdate({ _id: id, isDeleted: { $ne: true } }, { isDeleted: true });
    if (usuario) {
        const perfil = await proveedorModel.findOneAndUpdate({ usuario: id, isDeleted: { $ne: true } }, { isDeleted: true });
        if (perfil) await servicioModel.updateMany({ proveedor: perfil._id }, { isDeleted: true });
    }
    res.redirect(conAviso('/admin', usuario ? 'usuario-eliminado' : 'NOT_FOUND'));
};
