import { Request, Response } from 'express';
import servicioModel, { CATEGORIAS_VALIDAS, TIPOS_PRECIO_VALIDOS } from '../models/offering.model';
import '../models/Proveedor.model';
import '../models/Usuario.model';
import { ESTADOS_BOOKING, type EstadoBooking } from '../models/Booking.model';
import { createBookingSchema, updateBookingSchema } from '../schemas/Booking.schema';
import { createReviewSchema } from '../schemas/Review.schema';
import {
    createBooking,
    listBookingsFor,
    loadBookingWithAccess,
    updateBooking,
    transicionesPermitidas,
    puedeEditarDetalle,
    SERVICIO_NO_DISPONIBLE,
    type Actor
} from '../services/bookings.service';
import { createReview, listReviews, ratingSummaries, ratingSummary } from '../services/reviews.service';
import { listSupplierPhotos } from '../services/files.service';
import bookingModel from '../models/Booking.model';
import type { CurrentUser } from '../middleware/view-session.middleware';
import { render404, conAviso, currentUser, str, validId, toFieldErrors } from './view-helpers';

export const redirectToServices = (_req: Request, res: Response) => {
    res.redirect('/servicios');
};

/* ---------- GET /servicios (catálogo con filtros) ---------- */

const ORDENES = {
    recientes: { label: 'Más recientes' },
    'precio-asc': { label: 'Precio: menor a mayor' },
    'precio-desc': { label: 'Precio: mayor a menor' },
    calificacion: { label: 'Mejor calificados' }
} as const;
type Orden = keyof typeof ORDENES;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type UsuarioPublico = { _id: unknown; nombre?: string; apellido?: string; ciudad?: string; fotoPerfil?: string; isDeleted?: boolean };
type ProveedorPublico = { _id: unknown; usuario?: UsuarioPublico | null; disponible?: boolean; zonaCobertura?: string[] };

export const listServicesView = async (req: Request, res: Response) => {
    const q = str(req.query.q).slice(0, 100);
    const categoria = (CATEGORIAS_VALIDAS as readonly string[]).includes(String(req.query.categoria)) ? String(req.query.categoria) : '';
    const tipoPrecio = (TIPOS_PRECIO_VALIDOS as readonly string[]).includes(String(req.query.tipoPrecio)) ? String(req.query.tipoPrecio) : '';
    const orden: Orden = Object.hasOwn(ORDENES, String(req.query.orden)) ? (String(req.query.orden) as Orden) : 'recientes';
    const soloDisponibles = req.query.disponibles === '1';

    // El catálogo solo muestra servicios activos; los inactivos los ve su dueño en /panel
    const filtro: Record<string, unknown> = { isDeleted: { $ne: true }, activo: { $ne: false } };
    if (categoria) filtro.categoria = categoria;
    if (tipoPrecio) filtro.tipoPrecio = tipoPrecio;
    if (q) {
        const re = new RegExp(escapeRegex(q), 'i');
        filtro.$or = [{ titulo: re }, { descripcion: re }];
    }

    const encontrados = await servicioModel
        .find(filtro)
        .populate({
            path: 'proveedor',
            match: { isDeleted: { $ne: true } },
            select: 'usuario disponible zonaCobertura',
            populate: { path: 'usuario', select: 'nombre apellido ciudad fotoPerfil isDeleted' }
        })
        .sort({ createdAt: -1 })
        .lean();

    // Sin proveedor vivo (perfil o cuenta borrados) el servicio no se puede contratar
    let servicios = encontrados.filter((s) => {
        const p = s.proveedor as unknown as ProveedorPublico | null;
        return p && p.usuario && !p.usuario.isDeleted && (!soloDisponibles || p.disponible !== false);
    });

    const ratings = await ratingSummaries('servicio', servicios.map((s) => s._id));
    const conRating = servicios.map((s) => ({ ...s, rating: ratings.get(String(s._id)) ?? null }));

    if (orden === 'precio-asc') conRating.sort((a, b) => a.precio - b.precio);
    if (orden === 'precio-desc') conRating.sort((a, b) => b.precio - a.precio);
    if (orden === 'calificacion') {
        conRating.sort((a, b) => (b.rating?.promedio ?? 0) - (a.rating?.promedio ?? 0) || (b.rating?.total ?? 0) - (a.rating?.total ?? 0));
    }
    servicios = conRating;

    res.render('services/index', {
        title: 'Servicios',
        servicios: conRating,
        categorias: CATEGORIAS_VALIDAS,
        tiposPrecio: TIPOS_PRECIO_VALIDOS,
        ordenes: Object.entries(ORDENES).map(([value, o]) => ({ value, label: o.label })),
        filtros: { q, categoria, tipoPrecio, orden, soloDisponibles },
        hayFiltros: Boolean(q || categoria || tipoPrecio || soloDisponibles || orden !== 'recientes')
    });
};

/* ---------- Detalle ---------- */

const cargarServicio = (id: string) =>
    servicioModel
        .findOne({ _id: id, isDeleted: { $ne: true } })
        .populate({
            path: 'proveedor',
            populate: {
                path: 'usuario',
                select: 'nombre apellido correo telefono ciudad fotoPerfil isDeleted'
            }
        })
        .lean();

type ServicioDetalle = NonNullable<Awaited<ReturnType<typeof cargarServicio>>>;

/*
 * Qué bloque de acción ve cada quien en el detalle:
 *  - anónimo            → enlace a /login?next=/servicios/:id
 *  - dueño del servicio → badge "Es tu servicio" + editar
 *  - cliente / admin    → formulario "Solicitar servicio" (si el servicio está activo)
 *  - otro proveedor     → aviso de que los proveedores no solicitan
 */
const accionesDetalle = (servicio: ServicioDetalle, user: CurrentUser | null) => {
    const proveedor = servicio.proveedor as { usuario?: { _id?: unknown; isDeleted?: boolean } | null; isDeleted?: boolean } | null | undefined;
    const isOwner = !!user && String(proveedor?.usuario?._id) === user.id;
    const proveedorVivo = !!proveedor && !proveedor.isDeleted && !!proveedor.usuario && !proveedor.usuario.isDeleted;
    const disponible = servicio.activo !== false && proveedorVivo;
    const rolPermitido = !!user && !isOwner && (user.rol === 'cliente' || user.rol === 'admin');
    // Mismo requisito que POST /api/bookings (requireVerifiedEmail)
    const verificado = !!user?.emailVerified;

    return {
        isOwner,
        puedeEditar: isOwner || user?.rol === 'admin',
        disponible,
        puedeSolicitar: rolPermitido && disponible && verificado,
        necesitaVerificar: rolPermitido && disponible && !verificado,
        esOtroProveedor: !!user && !isOwner && user.rol === 'proveedor'
    };
};

const renderDetalle = async (
    res: Response,
    servicio: ServicioDetalle,
    extra: { errors?: Record<string, string>; values?: Record<string, string> } = {},
    status = 200
) => {
    const user: CurrentUser | null = res.locals.currentUser;
    const proveedorId = (servicio.proveedor as { _id?: unknown } | null)?._id;

    const [reviews, rating, ratingProveedor, fotos] = await Promise.all([
        listReviews({ servicio: servicio._id }),
        ratingSummary('servicio', servicio._id),
        proveedorId ? ratingSummary('proveedor', proveedorId) : null,
        proveedorId ? listSupplierPhotos(String(proveedorId)) : []
    ]);

    res.status(status).render('services/detail', {
        title: servicio.titulo,
        servicio,
        rating,
        ratingProveedor,
        fotos: fotos.filter((f) => f.url),
        reviews: reviews.map((r) => {
            const obj = r.toObject() as Record<string, unknown> & { usuario?: { _id?: unknown } | null };
            const esAutor = !!user && String(obj.usuario?._id) === user.id;
            return { ...obj, esAutor, puedeGestionar: esAutor || user?.rol === 'admin' };
        }),
        ...accionesDetalle(servicio, user),
        ...extra
    });
};

export const serviceDetailView = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const servicio = await cargarServicio(id);
    if (!servicio) return render404(res);

    await renderDetalle(res, servicio);
};

/* ---------- POST /servicios/:id/solicitar ---------- */

export const requestServiceSubmit = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    // Sin sesión → al login, volviendo al detalle (no a esta URL POST)
    const user: CurrentUser | null = res.locals.currentUser;
    if (!user) {
        res.redirect(`/login?next=${encodeURIComponent(`/servicios/${id}`)}`);
        return;
    }

    const servicio = await cargarServicio(id);
    if (!servicio) return render404(res);

    const acciones = accionesDetalle(servicio, user);
    if (!acciones.puedeSolicitar) {
        await renderDetalle(res, servicio, {
            errors: {
                general: acciones.necesitaVerificar
                    ? 'Debes verificar tu correo antes de solicitar servicios.'
                    : 'No puedes solicitar este servicio.'
            }
        }, 403);
        return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const values = {
        descripcion: typeof body.descripcion === 'string' ? body.descripcion : '',
        direccion: typeof body.direccion === 'string' ? body.direccion : '',
        fechaProgramada: typeof body.fechaProgramada === 'string' ? body.fechaProgramada : ''
    };

    // Los inputs vacíos llegan como "": se omiten porque los tres campos son opcionales
    const entrada: Record<string, string> = { servicio: id };
    for (const [k, v] of Object.entries(values)) if (v.trim() !== '') entrada[k] = v;

    const parsed = createBookingSchema.safeParse(entrada);
    if (!parsed.success) {
        await renderDetalle(res, servicio, { errors: toFieldErrors(parsed.error), values }, 400);
        return;
    }

    try {
        await createBooking(user.id, parsed.data);
        res.redirect('/mis-solicitudes?creada=1');
    } catch (error) {
        if (error instanceof Error && error.message === SERVICIO_NO_DISPONIBLE) {
            await renderDetalle(res, servicio, {
                errors: { general: 'Este servicio ya no está disponible.' },
                values
            }, 409);
            return;
        }
        throw error; // → página 500
    }
};

/* ---------- GET /mis-solicitudes ---------- */

const TITULOS: Record<CurrentUser['rol'], { titulo: string; vacio: string }> = {
    cliente: {
        titulo: 'Mis solicitudes',
        vacio: 'Todavía no has solicitado ningún servicio.'
    },
    proveedor: {
        titulo: 'Solicitudes recibidas',
        vacio: 'Aún no has recibido solicitudes para tus servicios.'
    },
    admin: {
        titulo: 'Todas las solicitudes',
        vacio: 'No hay solicitudes registradas.'
    }
};

const ETIQUETAS_ACCION: Record<EstadoBooking, { texto: string; clase: string }> = {
    aceptada: { texto: 'Aceptar', clase: 'btn' },
    rechazada: { texto: 'Rechazar', clase: 'btn btn-danger' },
    completada: { texto: 'Marcar completada', clase: 'btn' },
    cancelada: { texto: 'Cancelar solicitud', clase: 'btn btn-secondary' },
    pendiente: { texto: 'Pendiente', clase: 'btn' }
};

const ESTADOS_FINALES = new Set<string>(['rechazada', 'completada', 'cancelada']);

export const myRequestsView = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const estadoFiltro = (ESTADOS_BOOKING as readonly string[]).includes(String(req.query.estado)) ? String(req.query.estado) : '';

    const todas = (await listBookingsFor(user)).map((b) => b.toObject() as Record<string, unknown> & {
        _id: unknown; estado: EstadoBooking; usuario?: { _id?: unknown } | null;
    });

    const conteo: Record<string, number> = Object.fromEntries(ESTADOS_BOOKING.map((e) => [e, 0]));
    for (const b of todas) conteo[b.estado] = (conteo[b.estado] ?? 0) + 1;

    const visibles = estadoFiltro ? todas.filter((b) => b.estado === estadoFiltro) : todas;

    // Reseñas de estas solicitudes (una por booking)
    const reviews = await listReviews({ booking: { $in: visibles.map((b) => b._id) } });
    const reviewPorBooking = new Map(reviews.map((r) => [String(r.booking), r.toObject()]));

    const bookings = visibles.map((b) => {
        const actores = new Set<Actor>();
        if (user.rol === 'admin') actores.add('admin');
        if (String(b.usuario?._id) === user.id) actores.add('cliente');
        if (user.rol === 'proveedor') actores.add('proveedor'); // listBookingsFor ya filtra a sus servicios

        const review = reviewPorBooking.get(String(b._id)) ?? null;
        const esCliente = actores.has('cliente');
        return {
            ...b,
            acciones: transicionesPermitidas(b.estado, actores).map((destino) => ({ destino, ...ETIQUETAS_ACCION[destino] })),
            puedeEditar: puedeEditarDetalle(b.estado, actores),
            puedeEliminar: (esCliente || actores.has('admin')) && ESTADOS_FINALES.has(b.estado),
            review,
            esAutorReview: !!review && String((review as { usuario?: { _id?: unknown } }).usuario?._id) === user.id,
            puedeCalificar: !review && b.estado === 'completada' && esCliente,
            esCliente
        };
    });

    const textos = TITULOS[user.rol];
    res.render('bookings/index', {
        title: textos.titulo,
        ...textos,
        bookings,
        estados: ESTADOS_BOOKING.map((e) => ({ value: e, total: conteo[e] ?? 0 })),
        estadoFiltro,
        total: todas.length,
        mostrarCliente: user.rol !== 'cliente',
        success: req.query.creada === '1' ? 'Solicitud enviada. El proveedor la revisará pronto.' : undefined
    });
};

/* ---------- POST /solicitudes/:id/estado ---------- */

export const changeBookingStatusSubmit = async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const estado = str(req.body?.estado);
    if (!validId(id) || !(ESTADOS_BOOKING as readonly string[]).includes(estado)) return render404(res);

    const result = await updateBooking(id, currentUser(res), { estado: estado as EstadoBooking });
    if (!result.ok) return res.redirect(conAviso('/mis-solicitudes', result.reason));
    res.redirect(conAviso('/mis-solicitudes', `solicitud-${estado}`));
};

/* ---------- GET/POST /solicitudes/:id/editar (cliente, solo pendiente) ---------- */

const cargarSolicitudEditable = async (id: string, user: CurrentUser) => {
    if (!validId(id)) return null;
    const acceso = await loadBookingWithAccess(id, user);
    if (!acceso || !puedeEditarDetalle(acceso.booking.estado as EstadoBooking, acceso.actores)) return null;
    return acceso.booking.populate({ path: 'servicio', select: 'titulo' });
};

export const editBookingForm = async (req: Request, res: Response) => {
    const booking = await cargarSolicitudEditable(String(req.params.id), currentUser(res));
    if (!booking) return res.redirect(conAviso('/mis-solicitudes', 'DETAIL_LOCKED'));

    res.render('bookings/edit', {
        title: 'Editar solicitud',
        booking: booking.toObject(),
        values: {
            descripcion: booking.descripcion ?? '',
            direccion: booking.direccion ?? '',
            fechaProgramada: booking.fechaProgramada ?? ''
        }
    });
};

export const editBookingSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    const booking = await cargarSolicitudEditable(id, user);
    if (!booking) return res.redirect(conAviso('/mis-solicitudes', 'DETAIL_LOCKED'));

    const values = {
        descripcion: str(req.body?.descripcion),
        direccion: str(req.body?.direccion),
        fechaProgramada: str(req.body?.fechaProgramada)
    };
    const entrada: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) if (v !== '') entrada[k] = v;

    const parsed = updateBookingSchema.safeParse(entrada);
    if (!parsed.success) {
        res.status(400).render('bookings/edit', {
            title: 'Editar solicitud', booking: booking.toObject(), values, errors: toFieldErrors(parsed.error)
        });
        return;
    }

    const result = await updateBooking(id, user, parsed.data);
    res.redirect(conAviso('/mis-solicitudes', result.ok ? 'solicitud-editada' : result.reason));
};

/* ---------- POST /solicitudes/:id/eliminar (cliente dueño o admin, estados finales) ---------- */

export const deleteBookingSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    const filtro: Record<string, unknown> = {
        _id: id,
        isDeleted: { $ne: true },
        estado: { $in: [...ESTADOS_FINALES] }
    };
    if (user.rol !== 'admin') filtro.usuario = user.id;

    const booking = await bookingModel.findOneAndUpdate(filtro, { isDeleted: true });
    res.redirect(conAviso('/mis-solicitudes', booking ? 'solicitud-eliminada' : 'NOT_FOUND'));
};

/* ---------- POST /solicitudes/:id/resena (cliente con correo verificado) ---------- */

export const createReviewSubmit = async (req: Request, res: Response) => {
    const user = currentUser(res);
    const id = String(req.params.id);
    if (!validId(id)) return render404(res);

    if (!user.emailVerified) return res.redirect(conAviso('/mis-solicitudes', 'EMAIL_NOT_VERIFIED'));
    if (user.rol !== 'cliente' && user.rol !== 'admin') return res.redirect(conAviso('/mis-solicitudes', 'NOT_FOUND'));

    const parsed = createReviewSchema.safeParse({
        booking: id,
        calificacion: req.body?.calificacion,
        comentario: str(req.body?.comentario)
    });
    if (!parsed.success) return res.redirect(conAviso('/mis-solicitudes', 'resena-invalida'));

    const result = await createReview(user, parsed.data);
    if (!result.ok) {
        const code = result.reason === 'BOOKING_NOT_FOUND' || result.reason === 'SERVICE_NOT_FOUND' ? 'NOT_FOUND' : result.reason;
        return res.redirect(conAviso('/mis-solicitudes', code));
    }
    res.redirect(conAviso('/mis-solicitudes', 'resena-creada'));
};
