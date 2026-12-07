import { Request, Response } from 'express';
import usuarioModel from '../models/Usuario.model';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import bookingModel from '../models/Booking.model';
import { usuarioSchemaZod } from '../schemas/Usuario.schema';
import { listReviews } from '../services/reviews.service';
import { TOKEN_COOKIE, clearTokenCookieOptions } from '../middleware/view-session.middleware';
import { conAviso, currentUser, perfilDeUsuario, str, toFieldErrors } from './view-helpers';

/*
 * /mi-cuenta: todos los datos del usuario y edición de los que puede cambiar.
 *  - Editables: nombre, apellido, teléfono, ciudad, foto de perfil (URL).
 *  - Solo lectura: correo (cambiarlo saltaría la verificación), rol, verificación, Google.
 *  - Eliminar cuenta: soft delete; si es proveedor, también su perfil y servicios.
 */

const cargarDatos = async (userId: string) => {
    const [usuario, perfil, solicitudes, resenas] = await Promise.all([
        usuarioModel.findById(userId).lean(),
        perfilDeUsuario(userId),
        bookingModel.countDocuments({ usuario: userId, isDeleted: { $ne: true } }),
        listReviews({ usuario: userId })
    ]);
    return {
        usuario,
        perfil: perfil?.toObject() ?? null,
        solicitudes,
        resenas: resenas.map((r) => r.toObject())
    };
};

export const accountView = async (_req: Request, res: Response) => {
    const datos = await cargarDatos(currentUser(res).id);
    if (!datos.usuario) return res.redirect('/login');

    const u = datos.usuario;
    res.render('account/index', {
        title: 'Mi cuenta',
        ...datos,
        conGoogle: Boolean(u.googleId),
        values: {
            nombre: u.nombre,
            apellido: u.apellido,
            telefono: u.telefono ?? '',
            ciudad: u.ciudad ?? '',
            fotoPerfil: u.fotoPerfil ?? ''
        }
    });
};

export const accountSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const values = {
        nombre: str(req.body?.nombre),
        apellido: str(req.body?.apellido),
        telefono: str(req.body?.telefono),
        ciudad: str(req.body?.ciudad),
        fotoPerfil: str(req.body?.fotoPerfil)
    };

    // Los opcionales vacíos se borran; nombre y apellido son obligatorios
    const entrada: Record<string, string> = { nombre: values.nombre, apellido: values.apellido };
    for (const k of ['telefono', 'ciudad', 'fotoPerfil'] as const) if (values[k]) entrada[k] = values[k];

    const parsed = usuarioSchemaZod.safeParse(entrada);
    const errors = parsed.success ? {} : toFieldErrors(parsed.error);
    if (!values.nombre) errors.nombre = 'El nombre es obligatorio';
    if (!values.apellido) errors.apellido = 'El apellido es obligatorio';
    if (values.fotoPerfil && !/^https?:\/\//i.test(values.fotoPerfil)) errors.fotoPerfil = 'Debe ser una URL http(s)';

    if (!parsed.success || Object.keys(errors).length > 0) {
        const datos = await cargarDatos(user.id);
        res.status(400).render('account/index', {
            title: 'Mi cuenta', ...datos, conGoogle: Boolean(datos.usuario?.googleId), values, errors
        });
        return;
    }

    const unset: Record<string, 1> = {};
    for (const k of ['telefono', 'ciudad', 'fotoPerfil'] as const) if (!values[k]) unset[k] = 1;

    await usuarioModel.updateOne(
        { _id: user.id, isDeleted: { $ne: true } },
        { $set: entrada, ...(Object.keys(unset).length > 0 ? { $unset: unset } : {}) },
        { runValidators: true }
    );
    res.redirect(conAviso('/mi-cuenta', 'cuenta-actualizada'));
};

export const deleteAccountSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);

    // Confirmación explícita: hay que escribir ELIMINAR
    if (str(req.body?.confirmar).toUpperCase() !== 'ELIMINAR') {
        const datos = await cargarDatos(user.id);
        res.status(400).render('account/index', {
            title: 'Mi cuenta',
            ...datos,
            conGoogle: Boolean(datos.usuario?.googleId),
            values: {
                nombre: datos.usuario?.nombre,
                apellido: datos.usuario?.apellido,
                telefono: datos.usuario?.telefono ?? '',
                ciudad: datos.usuario?.ciudad ?? '',
                fotoPerfil: datos.usuario?.fotoPerfil ?? ''
            },
            errors: { confirmar: 'Escribe ELIMINAR para confirmar' }
        });
        return;
    }

    await usuarioModel.updateOne({ _id: user.id }, { isDeleted: true });
    const perfil = await proveedorModel.findOneAndUpdate({ usuario: user.id, isDeleted: { $ne: true } }, { isDeleted: true });
    if (perfil) await servicioModel.updateMany({ proveedor: perfil._id }, { isDeleted: true });

    res.clearCookie(TOKEN_COOKIE, clearTokenCookieOptions);
    res.render('auth/message', {
        title: 'Cuenta eliminada',
        tipo: 'info',
        mensaje: 'Tu cuenta se eliminó. Gracias por usar Marketplace Servicios.',
        accion: { href: '/servicios', texto: 'Ir al catálogo' },
        currentUser: null
    });
};
