import { Request, Response } from 'express';
import multer from 'multer';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import usuarioModel from '../models/Usuario.model';
import fileModel from '../models/File.model';
import { provedoorSchema } from '../schemas/Proveedor.schema';
import { geocodeSupplierSchema } from '../schemas/Geocode.schema';
import { listSupplierPhotos, createSupplierPhoto, deleteFile } from '../services/files.service';
import { isStorageConfigured, StorageError } from '../services/storage.service';
import { geocode, ExternalServiceError } from '../services/geocode.client';
import { listReviews, ratingSummaries, ratingSummary } from '../services/reviews.service';
import { listBookingsFor } from '../services/bookings.service';
import { uploadSingleFile, UploadError } from '../middleware/upload.middleware';
import { MAX_FILE_SIZE_BYTES } from '../constants/uploads';
import { moduleLogger } from '../config/logger';
import {
    render404,
    render403,
    conAviso,
    currentUser,
    perfilDeUsuario,
    proveedorEditable,
    str,
    validId,
    toFieldErrors
} from './view-helpers';

const log = moduleLogger('views');

const USUARIO_PUBLICO = 'nombre apellido correo telefono ciudad fotoPerfil isDeleted createdAt';

/* ---------- GET /proveedores (directorio público) ---------- */

export const suppliersListView = async (req: Request, res: Response) => {
    const q = str(req.query.q).slice(0, 100).toLowerCase();

    const proveedores = (await proveedorModel
        .find({ isDeleted: { $ne: true } })
        .populate('usuario', USUARIO_PUBLICO)
        .sort({ createdAt: -1 })
        .lean())
        .filter((p) => {
            const u = p.usuario as unknown as { nombre?: string; apellido?: string; ciudad?: string; isDeleted?: boolean } | null;
            if (!u || u.isDeleted) return false;
            if (!q) return true;
            const texto = [u.nombre, u.apellido, u.ciudad, p.descripcion, ...(p.zonaCobertura ?? [])].join(' ').toLowerCase();
            return texto.includes(q);
        });

    const ids = proveedores.map((p) => p._id);
    const [ratings, servicios] = await Promise.all([
        ratingSummaries('proveedor', ids),
        servicioModel.aggregate<{ _id: unknown; total: number }>([
            { $match: { proveedor: { $in: ids }, isDeleted: { $ne: true }, activo: { $ne: false } } },
            { $group: { _id: '$proveedor', total: { $sum: 1 } } }
        ])
    ]);
    const serviciosPorProveedor = new Map(servicios.map((s) => [String(s._id), s.total]));

    res.render('suppliers/index', {
        title: 'Proveedores',
        q,
        proveedores: proveedores.map((p) => ({
            ...p,
            rating: ratings.get(String(p._id)) ?? null,
            totalServicios: serviciosPorProveedor.get(String(p._id)) ?? 0
        }))
    });
};

/* ---------- GET /proveedores/:id (perfil público) ---------- */

export const supplierDetailView = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const proveedor = await proveedorModel
        .findOne({ _id: id, isDeleted: { $ne: true } })
        .populate('usuario', USUARIO_PUBLICO)
        .lean();
    const usuario = proveedor?.usuario as unknown as { _id: unknown; isDeleted?: boolean } | null | undefined;
    if (!proveedor || !usuario || usuario.isDeleted) return render404(res);

    const user = res.locals.currentUser as { id: string; rol: string } | null;
    const esDueno = !!user && String(usuario._id) === user.id;
    const puedeEditar = esDueno || user?.rol === 'admin';

    const [servicios, fotos, reviews, rating] = await Promise.all([
        servicioModel
            .find({ proveedor: proveedor._id, isDeleted: { $ne: true }, ...(puedeEditar ? {} : { activo: { $ne: false } }) })
            .sort({ createdAt: -1 })
            .lean(),
        listSupplierPhotos(proveedor._id),
        listReviews({ proveedor: proveedor._id }),
        ratingSummary('proveedor', proveedor._id)
    ]);
    const ratingsServicios = await ratingSummaries('servicio', servicios.map((s) => s._id));

    res.render('suppliers/detail', {
        title: `${(proveedor.usuario as unknown as { nombre: string }).nombre} · Proveedor`,
        proveedor,
        servicios: servicios.map((s) => ({ ...s, rating: ratingsServicios.get(String(s._id)) ?? null })),
        // Quien edita ve también las fotos sin URL (storage caído) para poder borrarlas
        fotos: puedeEditar ? fotos : fotos.filter((f) => f.url),
        reviews: reviews.map((r) => r.toObject()),
        rating,
        esDueno,
        puedeEditar,
        storageListo: isStorageConfigured(),
        maxFotoKb: Math.round(MAX_FILE_SIZE_BYTES / 1024),
        mapa: proveedor.ubicacion ? mapaUrls(proveedor.ubicacion.lat, proveedor.ubicacion.lng) : null
    });
};

// Mapa de OpenStreetMap (iframe embebido + enlace)
const mapaUrls = (lat: number, lng: number) => {
    const d = 0.01;
    const bbox = [lng - d, lat - d, lng + d, lat + d].map((n) => n.toFixed(5)).join('%2C');
    return {
        embed: `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat.toFixed(5)}%2C${lng.toFixed(5)}`,
        enlace: `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lng.toFixed(5)}#map=15/${lat.toFixed(5)}/${lng.toFixed(5)}`
    };
};

/* ---------- GET /panel (proveedor) ---------- */

export const providerPanelView = async (req: Request, res: Response) => {
    const user = currentUser(res);
    if (user.rol === 'admin') return res.redirect('/admin');

    const perfil = await perfilDeUsuario(user.id);
    if (!perfil) return res.redirect(conAviso('/proveedores/nuevo', 'perfil-requerido'));

    const [servicios, fotos, bookings, rating, reviews] = await Promise.all([
        servicioModel.find({ proveedor: perfil._id, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).lean(),
        listSupplierPhotos(perfil._id),
        listBookingsFor(user),
        ratingSummary('proveedor', perfil._id),
        listReviews({ proveedor: perfil._id })
    ]);
    const ratingsServicios = await ratingSummaries('servicio', servicios.map((s) => s._id));

    const porEstado = (estado: string) => bookings.filter((b) => b.estado === estado).length;

    res.render('panel/index', {
        title: 'Panel de proveedor',
        perfil: perfil.toObject(),
        servicios: servicios.map((s) => ({ ...s, rating: ratingsServicios.get(String(s._id)) ?? null })),
        fotos,
        storageListo: isStorageConfigured(),
        maxFotoKb: Math.round(MAX_FILE_SIZE_BYTES / 1024),
        resumen: {
            pendientes: porEstado('pendiente'),
            aceptadas: porEstado('aceptada'),
            completadas: porEstado('completada'),
            total: bookings.length
        },
        rating,
        ultimasResenas: reviews.slice(0, 5).map((r) => r.toObject()),
        mapa: perfil.ubicacion ? mapaUrls(perfil.ubicacion.lat, perfil.ubicacion.lng) : null
    });
};

/* ---------- Formulario de perfil (alta y edición) ---------- */

type PerfilValues = { descripcion: string; experienciaAnios: string; zonaCobertura: string; disponible: boolean; usuario?: string };

const leerPerfil = (body: Record<string, unknown>): PerfilValues => ({
    descripcion: str(body.descripcion),
    experienciaAnios: str(body.experienciaAnios),
    zonaCobertura: str(body.zonaCobertura),
    disponible: body.disponible === 'on',
    usuario: str(body.usuario)
});

// Zonas: separadas por comas o saltos de línea
const zonas = (texto: string) => texto.split(/[,\n]/).map((z) => z.trim()).filter(Boolean).slice(0, 30);

const validarPerfil = (values: PerfilValues) => {
    const errors: Record<string, string> = {};
    const anios = Number(values.experienciaAnios);
    if (values.experienciaAnios === '' || !Number.isFinite(anios)) {
        errors.experienciaAnios = 'Indica tus años de experiencia (número)';
    }

    const parsed = provedoorSchema.safeParse({
        descripcion: values.descripcion,
        experienciaAnios: Number.isFinite(anios) ? anios : 0,
        disponible: values.disponible,
        ...(zonas(values.zonaCobertura).length > 0 ? { zonaCobertura: zonas(values.zonaCobertura) } : {})
    });
    if (!parsed.success) Object.assign(errors, { ...toFieldErrors(parsed.error), ...errors });

    return { errors, data: parsed.success ? parsed.data : null };
};

// Usuarios proveedor sin perfil (para que el admin cree uno a su nombre)
const proveedoresSinPerfil = async () => {
    const conPerfil = await proveedorModel.find({ isDeleted: { $ne: true } }).distinct('usuario');
    return usuarioModel
        .find({ rol: 'proveedor', isDeleted: { $ne: true }, _id: { $nin: conPerfil } })
        .select('nombre apellido correo')
        .sort({ nombre: 1 })
        .lean();
};

export const newProfileForm = async (_req: Request, res: Response) => {
    const user = currentUser(res);
    if (user.rol === 'proveedor') {
        const perfil = await perfilDeUsuario(user.id);
        if (perfil) return res.redirect(`/proveedores/${perfil._id}/editar`);
    }

    res.render('panel/profile-form', {
        title: 'Crear perfil de proveedor',
        nuevo: true,
        esAdmin: user.rol === 'admin',
        candidatos: user.rol === 'admin' ? await proveedoresSinPerfil() : [],
        values: { disponible: true }
    });
};

export const newProfileSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const values = leerPerfil(req.body ?? {});
    const { errors, data } = validarPerfil(values);

    let usuarioId = user.id;
    if (user.rol === 'admin') {
        if (!validId(values.usuario)) errors.usuario = 'Elige a qué usuario proveedor pertenece el perfil';
        else usuarioId = values.usuario as string;
    }

    if (!errors.usuario) {
        const existente = await perfilDeUsuario(usuarioId);
        if (existente) errors.general = 'Ese usuario ya tiene un perfil de proveedor.';
    }

    if (Object.keys(errors).length > 0 || !data) {
        res.status(400).render('panel/profile-form', {
            title: 'Crear perfil de proveedor',
            nuevo: true,
            esAdmin: user.rol === 'admin',
            candidatos: user.rol === 'admin' ? await proveedoresSinPerfil() : [],
            values,
            errors
        });
        return;
    }

    const perfil = await proveedorModel.create({
        usuario: usuarioId,
        descripcion: data.descripcion,
        experienciaAnios: data.experienciaAnios,
        disponible: data.disponible,
        zonaCobertura: data.zonaCobertura ?? []
    });
    res.redirect(conAviso(user.rol === 'admin' ? `/proveedores/${perfil._id}` : '/panel', 'perfil-creado'));
};

export const editProfileForm = async (req: Request, res: Response) => {
    const perfil = await proveedorEditable(String(req.params.id), currentUser(res));
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);

    res.render('panel/profile-form', {
        title: 'Editar perfil de proveedor',
        perfil: perfil.toObject(),
        values: {
            descripcion: perfil.descripcion,
            experienciaAnios: String(perfil.experienciaAnios),
            zonaCobertura: (perfil.zonaCobertura ?? []).join(', '),
            disponible: perfil.disponible !== false
        }
    });
};

export const editProfileSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const perfil = await proveedorEditable(String(req.params.id), user);
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);

    const values = leerPerfil(req.body ?? {});
    const { errors, data } = validarPerfil(values);
    if (Object.keys(errors).length > 0 || !data) {
        res.status(400).render('panel/profile-form', {
            title: 'Editar perfil de proveedor', perfil: perfil.toObject(), values, errors
        });
        return;
    }

    perfil.set({
        descripcion: data.descripcion,
        experienciaAnios: data.experienciaAnios,
        disponible: data.disponible,
        zonaCobertura: data.zonaCobertura ?? []
    });
    await perfil.save();

    const destino = String(perfil.usuario) === user.id ? '/panel' : `/proveedores/${perfil._id}`;
    res.redirect(conAviso(destino, 'perfil-actualizado'));
};

// POST /proveedores/:id/eliminar → marca el perfil y sus servicios como eliminados (igual que DELETE /api/suppliers/:id)
export const deleteProfileSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const perfil = await proveedorEditable(String(req.params.id), user);
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);

    perfil.isDeleted = true;
    await perfil.save();
    await servicioModel.updateMany({ proveedor: perfil._id }, { isDeleted: true });

    res.redirect(conAviso(user.rol === 'admin' ? '/admin' : '/servicios', 'perfil-eliminado'));
};

/* ---------- POST /proveedores/:id/fotos (multipart, campo "file") ---------- */

const destinoPerfil = (perfil: { _id: unknown; usuario: unknown }, userId: string) =>
    String(perfil.usuario) === userId ? '/panel' : `/proveedores/${perfil._id}`;

export const uploadPhotoSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const perfil = await proveedorEditable(String(req.params.id), user);
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);
    const volver = destinoPerfil(perfil, user.id);

    // multer en memoria; sus errores se convierten en avisos, no en página 500
    const uploadError = await new Promise<unknown>((resolve) => uploadSingleFile(req, res, resolve));
    try {
        if (uploadError) throw uploadError;
        if (!req.file || req.file.size === 0) return res.redirect(conAviso(volver, 'FILE_REQUIRED'));

        await createSupplierPhoto({ supplierId: String(perfil._id), ownerId: user.id, file: req.file });
        res.redirect(conAviso(volver, 'foto-subida'));
    } catch (err) {
        if (err instanceof multer.MulterError) {
            return res.redirect(conAviso(volver, err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'INVALID_UPLOAD'));
        }
        if (err instanceof UploadError) return res.redirect(conAviso(volver, err.code));
        if (err instanceof StorageError) {
            log.warn({ err, code: err.code }, 'Subida de foto desde la vista falló');
            return res.redirect(conAviso(volver, err.code === 'STORAGE_NOT_CONFIGURED' ? 'STORAGE_NOT_CONFIGURED' : 'STORAGE_ERROR'));
        }
        throw err;
    }
};

/* ---------- POST /fotos/:id/eliminar ---------- */

export const deletePhotoSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const file = await fileModel.findOne({ _id: id, isDeleted: { $ne: true } }).select('key supplier');
    if (!file) return render404(res);
    const perfil = await proveedorEditable(String(file.supplier), user);
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);

    const volver = destinoPerfil(perfil, user.id);
    try {
        await deleteFile(file, String(perfil._id));
        res.redirect(conAviso(volver, 'foto-eliminada'));
    } catch (err) {
        if (err instanceof StorageError) {
            return res.redirect(conAviso(volver, err.code === 'STORAGE_NOT_CONFIGURED' ? 'STORAGE_NOT_CONFIGURED' : 'STORAGE_ERROR'));
        }
        throw err;
    }
};

/* ---------- POST /proveedores/:id/ubicacion (Nominatim) ---------- */

export const geocodeSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const perfil = await proveedorEditable(String(req.params.id), user);
    if (perfil === 'not-found') return render404(res);
    if (perfil === 'forbidden') return render403(res);
    const volver = destinoPerfil(perfil, user.id);

    const texto = str(req.body?.query);
    const parsed = geocodeSupplierSchema.safeParse(texto ? { query: texto } : {});
    if (!parsed.success) return res.redirect(conAviso(volver, 'GEOCODE_QUERY_INVALID'));

    // Igual que la API: sin texto se usa "<primera zona>, <ciudad del usuario>"
    let query = parsed.data?.query;
    if (!query) {
        const dueno = await usuarioModel.findById(perfil.usuario).select('ciudad').lean();
        query = [perfil.zonaCobertura?.[0], dueno?.ciudad].map((s) => s?.trim()).filter(Boolean).join(', ');
    }
    if (!query) return res.redirect(conAviso(volver, 'GEOCODE_QUERY_REQUIRED'));

    try {
        const result = await geocode(query);
        if (!result) return res.redirect(conAviso(volver, 'GEOCODE_NO_RESULTS'));

        perfil.set('ubicacion', {
            lat: result.lat,
            lng: result.lon,
            displayName: result.displayName,
            query,
            geocodedAt: new Date()
        });
        await perfil.save();
        res.redirect(conAviso(volver, 'ubicacion-actualizada'));
    } catch (err) {
        if (err instanceof ExternalServiceError) return res.redirect(conAviso(volver, 'EXTERNAL_SERVICE_ERROR'));
        throw err;
    }
};
