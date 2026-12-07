import { Request, Response } from 'express';
import { Types } from 'mongoose';
import servicioModel, { CATEGORIAS_VALIDAS, TIPOS_PRECIO_VALIDOS } from '../models/offering.model';
import proveedorModel from '../models/Proveedor.model';
import { serviceSchemaZod } from '../schemas/Offering.schemas';
import {
    render404,
    render403,
    conAviso,
    currentUser,
    perfilDeUsuario,
    servicioEditable,
    str,
    validId,
    toFieldErrors
} from './view-helpers';
import type { CurrentUser } from '../middleware/view-session.middleware';

/*
 * Alta / edición / baja de servicios desde las vistas.
 * Mismas reglas que /api/services:
 *  - Crear: proveedor (con perfil) o admin (eligiendo el proveedor).
 *  - Editar, activar/desactivar, eliminar: dueño del servicio o admin.
 */

type ServicioValues = {
    titulo: string;
    descripcion: string;
    categoria: string;
    precio: string;
    tipoPrecio: string;
    activo: boolean;
    proveedor: string;
};

const leer = (body: Record<string, unknown>): ServicioValues => ({
    titulo: str(body.titulo),
    descripcion: str(body.descripcion),
    categoria: str(body.categoria),
    precio: str(body.precio),
    tipoPrecio: str(body.tipoPrecio),
    activo: body.activo === 'on',
    proveedor: str(body.proveedor)
});

const validar = (values: ServicioValues) => {
    const parsed = serviceSchemaZod.safeParse({
        titulo: values.titulo,
        descripcion: values.descripcion,
        categoria: values.categoria,
        precio: values.precio === '' ? undefined : values.precio,
        tipoPrecio: values.tipoPrecio,
        activo: values.activo
    });
    if (parsed.success) return { data: parsed.data, errors: {} as Record<string, string> };

    const errors = toFieldErrors(parsed.error);
    if (values.precio === '') errors.precio = 'El precio es obligatorio';
    return { data: null, errors };
};

// Para el admin: lista de proveedores a los que puede asignar el servicio
const opcionesProveedor = async () => {
    const proveedores = await proveedorModel
        .find({ isDeleted: { $ne: true } })
        .populate('usuario', 'nombre apellido correo isDeleted')
        .lean();
    return proveedores
        .filter((p) => !(p.usuario as unknown as { isDeleted?: boolean } | null)?.isDeleted)
        .map((p) => {
            const u = p.usuario as unknown as { nombre?: string; apellido?: string; correo?: string } | null;
            return { _id: String(p._id), nombre: `${u?.nombre ?? ''} ${u?.apellido ?? ''}`.trim(), correo: u?.correo ?? '' };
        });
};

const renderForm = async (
    res: Response,
    user: CurrentUser,
    data: { servicio?: unknown; values: Partial<ServicioValues>; errors?: Record<string, string> },
    status = 200
) => {
    const nuevo = !data.servicio;
    res.status(status).render('services/form', {
        title: nuevo ? 'Publicar servicio' : 'Editar servicio',
        nuevo,
        servicio: data.servicio,
        values: data.values,
        errors: data.errors,
        categorias: CATEGORIAS_VALIDAS,
        tiposPrecio: TIPOS_PRECIO_VALIDOS,
        esAdmin: user.rol === 'admin',
        proveedores: nuevo && user.rol === 'admin' ? await opcionesProveedor() : []
    });
};

/* ---------- GET/POST /servicios/nuevo ---------- */

export const newServiceForm = async (req: Request, res: Response) => {
    const user = currentUser(res);
    if (user.rol === 'proveedor' && !(await perfilDeUsuario(user.id))) {
        return res.redirect(conAviso('/proveedores/nuevo', 'perfil-requerido'));
    }
    const proveedor = validId(req.query.proveedor) ? String(req.query.proveedor) : '';
    await renderForm(res, user, { values: { activo: true, proveedor } });
};

export const newServiceSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const values = leer(req.body ?? {});
    const { data, errors } = validar(values);

    let proveedorId: Types.ObjectId | null = null;
    if (user.rol === 'proveedor') {
        const perfil = await perfilDeUsuario(user.id);
        if (!perfil) return res.redirect(conAviso('/proveedores/nuevo', 'perfil-requerido'));
        proveedorId = perfil._id;
    } else {
        const perfil = validId(values.proveedor)
            ? await proveedorModel.findOne({ _id: values.proveedor, isDeleted: { $ne: true } }).select('_id')
            : null;
        if (!perfil) errors.proveedor = 'Elige el proveedor que ofrece el servicio';
        else proveedorId = perfil._id;
    }

    if (!data || Object.keys(errors).length > 0) {
        await renderForm(res, user, { values, errors }, 400);
        return;
    }

    if (!proveedorId) return render404(res);
    const servicio = await servicioModel.create({ ...data, proveedor: proveedorId });
    res.redirect(conAviso(`/servicios/${servicio._id}`, 'servicio-creado'));
};

/* ---------- GET/POST /servicios/:id/editar ---------- */

export const editServiceForm = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const servicio = await servicioEditable(String(req.params.id), user);
    if (servicio === 'not-found') return render404(res);
    if (servicio === 'forbidden') return render403(res, 'Solo el proveedor dueño del servicio o un admin pueden editarlo.');

    await renderForm(res, user, {
        servicio: servicio.toObject(),
        values: {
            titulo: servicio.titulo,
            descripcion: servicio.descripcion,
            categoria: servicio.categoria,
            precio: String(servicio.precio),
            tipoPrecio: servicio.tipoPrecio,
            activo: servicio.activo !== false
        }
    });
};

export const editServiceSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const servicio = await servicioEditable(String(req.params.id), user);
    if (servicio === 'not-found') return render404(res);
    if (servicio === 'forbidden') return render403(res, 'Solo el proveedor dueño del servicio o un admin pueden editarlo.');

    const values = leer(req.body ?? {});
    const { data, errors } = validar(values);
    if (!data) {
        await renderForm(res, user, { servicio: servicio.toObject(), values, errors }, 400);
        return;
    }

    // El proveedor no se reasigna (igual que PUT /api/services/:id)
    servicio.set({
        titulo: data.titulo,
        descripcion: data.descripcion,
        categoria: data.categoria,
        precio: data.precio,
        tipoPrecio: data.tipoPrecio,
        activo: data.activo
    });
    await servicio.save();
    res.redirect(conAviso(`/servicios/${servicio._id}`, 'servicio-actualizado'));
};

/* ---------- POST /servicios/:id/estado (activar / desactivar) ---------- */

export const toggleServiceSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const servicio = await servicioEditable(String(req.params.id), user);
    if (servicio === 'not-found') return render404(res);
    if (servicio === 'forbidden') return render403(res);

    servicio.activo = str(req.body?.activo) === 'true';
    await servicio.save();

    const volver = str(req.body?.volver) === 'panel' ? '/panel' : `/servicios/${servicio._id}`;
    res.redirect(conAviso(volver, servicio.activo ? 'servicio-activado' : 'servicio-desactivado'));
};

/* ---------- POST /servicios/:id/eliminar (soft delete) ---------- */

export const deleteServiceSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const servicio = await servicioEditable(String(req.params.id), user);
    if (servicio === 'not-found') return render404(res);
    if (servicio === 'forbidden') return render403(res);

    servicio.isDeleted = true;
    await servicio.save();
    res.redirect(conAviso(user.rol === 'admin' ? '/admin' : '/panel', 'servicio-eliminado'));
};
