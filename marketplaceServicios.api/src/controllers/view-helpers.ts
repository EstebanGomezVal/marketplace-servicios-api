import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { isValidObjectId } from 'mongoose';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import type { CurrentUser } from '../middleware/view-session.middleware';

/*
 * Utilidades compartidas por los controladores de vistas HTML.
 *  - Avisos (flash) por código en la query (?aviso=CODIGO): el texto sale de este
 *    diccionario, nunca de la URL, así que no se puede inyectar contenido.
 *  - 403/404 en HTML, guard de rol y helpers de permisos (dueño o admin).
 */

type Aviso = { tipo: 'success' | 'error' | 'info'; texto: string };

export const AVISOS: Record<string, Aviso> = {
    // Servicios
    'servicio-creado': { tipo: 'success', texto: 'Servicio publicado.' },
    'servicio-actualizado': { tipo: 'success', texto: 'Servicio actualizado.' },
    'servicio-activado': { tipo: 'success', texto: 'El servicio vuelve a aparecer en el catálogo.' },
    'servicio-desactivado': { tipo: 'info', texto: 'El servicio quedó oculto del catálogo. Puedes reactivarlo cuando quieras.' },
    'servicio-eliminado': { tipo: 'success', texto: 'Servicio eliminado.' },
    // Perfil de proveedor
    'perfil-creado': { tipo: 'success', texto: 'Perfil de proveedor creado. Ya puedes publicar servicios.' },
    'perfil-actualizado': { tipo: 'success', texto: 'Perfil de proveedor actualizado.' },
    'perfil-eliminado': { tipo: 'success', texto: 'Perfil de proveedor eliminado junto con sus servicios.' },
    'perfil-requerido': { tipo: 'info', texto: 'Primero crea tu perfil de proveedor para poder publicar servicios.' },
    // Fotos
    'foto-subida': { tipo: 'success', texto: 'Foto subida.' },
    'foto-eliminada': { tipo: 'success', texto: 'Foto eliminada.' },
    FILE_REQUIRED: { tipo: 'error', texto: 'Selecciona una imagen para subir.' },
    FILE_TOO_LARGE: { tipo: 'error', texto: 'La imagen es demasiado grande.' },
    INVALID_FILE_TYPE: { tipo: 'error', texto: 'Solo se permiten imágenes JPEG, PNG o WEBP.' },
    INVALID_UPLOAD: { tipo: 'error', texto: 'No se pudo leer el archivo enviado.' },
    STORAGE_NOT_CONFIGURED: { tipo: 'error', texto: 'El almacenamiento de fotos no está configurado en este servidor.' },
    STORAGE_ERROR: { tipo: 'error', texto: 'El almacenamiento de fotos falló. Intenta de nuevo más tarde.' },
    // Ubicación
    'ubicacion-actualizada': { tipo: 'success', texto: 'Ubicación actualizada.' },
    GEOCODE_NO_RESULTS: { tipo: 'error', texto: 'No se encontró esa ubicación. Prueba con otra dirección o colonia.' },
    GEOCODE_QUERY_REQUIRED: { tipo: 'error', texto: 'Escribe una dirección, o registra una zona de cobertura o tu ciudad.' },
    GEOCODE_QUERY_INVALID: { tipo: 'error', texto: 'La dirección debe tener entre 3 y 200 caracteres.' },
    EXTERNAL_SERVICE_ERROR: { tipo: 'error', texto: 'El servicio de mapas no respondió. Intenta de nuevo en unos minutos.' },
    // Solicitudes
    'solicitud-aceptada': { tipo: 'success', texto: 'Solicitud aceptada. Avisamos al cliente por correo.' },
    'solicitud-rechazada': { tipo: 'info', texto: 'Solicitud rechazada.' },
    'solicitud-completada': { tipo: 'success', texto: 'Servicio marcado como completado. El cliente ya puede calificarlo.' },
    'solicitud-cancelada': { tipo: 'info', texto: 'Solicitud cancelada.' },
    'solicitud-editada': { tipo: 'success', texto: 'Detalles de la solicitud actualizados.' },
    'solicitud-eliminada': { tipo: 'success', texto: 'Solicitud eliminada de tu historial.' },
    TRANSITION: { tipo: 'error', texto: 'Ese cambio de estado ya no es posible (la solicitud cambió). Revisa su estado actual.' },
    DETAIL_LOCKED: { tipo: 'error', texto: 'Solo puedes editar los detalles mientras la solicitud está pendiente.' },
    // Reseñas
    'resena-creada': { tipo: 'success', texto: '¡Gracias! Tu reseña quedó publicada.' },
    'resena-actualizada': { tipo: 'success', texto: 'Reseña actualizada.' },
    'resena-eliminada': { tipo: 'success', texto: 'Reseña eliminada.' },
    'resena-invalida': { tipo: 'error', texto: 'Elige una calificación de 1 a 5 y escribe un comentario (máx. 1000 caracteres).' },
    NOT_COMPLETED: { tipo: 'error', texto: 'Solo puedes calificar servicios completados.' },
    ALREADY_REVIEWED: { tipo: 'error', texto: 'Esta solicitud ya tiene una reseña.' },
    EMAIL_NOT_VERIFIED: { tipo: 'error', texto: 'Verifica tu correo para poder dejar reseñas.' },
    // Cuenta / admin
    'cuenta-actualizada': { tipo: 'success', texto: 'Tus datos se guardaron.' },
    'rol-actualizado': { tipo: 'success', texto: 'Rol actualizado.' },
    'usuario-eliminado': { tipo: 'success', texto: 'Usuario eliminado.' },
    NO_SELF: { tipo: 'error', texto: 'No puedes cambiar tu propio rol ni eliminar tu cuenta desde el panel de administración.' },
    NOT_FOUND: { tipo: 'error', texto: 'No encontramos lo que buscabas (puede que ya no exista).' }
};

// Middleware de las rutas HTML: ?aviso=CODIGO → res.locals.aviso
export const loadAviso = (req: Request, res: Response, next: NextFunction) => {
    const code = typeof req.query.aviso === 'string' ? req.query.aviso : '';
    res.locals.aviso = Object.hasOwn(AVISOS, code) ? AVISOS[code] : null;
    next();
};

// "/panel" + "servicio-creado" → "/panel?aviso=servicio-creado"
export const conAviso = (path: string, code: string) =>
    `${path}${path.includes('?') ? '&' : '?'}aviso=${encodeURIComponent(code)}`;

/* ---------- Respuestas de error en HTML ---------- */

export const render404 = (res: Response) => {
    res.status(404).render('errors/404', { title: 'Página no encontrada' });
};

export const render403 = (res: Response, mensaje = 'No tienes permiso para ver esta página.') => {
    res.status(403).render('errors/403', { title: 'Sin permiso', mensaje });
};

// Después de requireViewAuth
export const requireViewRole = (...roles: CurrentUser['rol'][]) =>
    (_req: Request, res: Response, next: NextFunction) => {
        const user: CurrentUser | null = res.locals.currentUser;
        if (user && roles.includes(user.rol)) return next();
        render403(res);
    };

export const currentUser = (res: Response): CurrentUser => res.locals.currentUser as CurrentUser;

/* ---------- Formularios ---------- */

export const toFieldErrors = (error: ZodError) => {
    const errors: Record<string, string> = {};
    for (const issue of error.issues) {
        const field = String(issue.path[0] ?? 'general');
        if (!errors[field]) errors[field] = issue.message;
    }
    return errors;
};

export const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export const validId = (id: unknown): id is string => typeof id === 'string' && isValidObjectId(id) && id.length === 24;

/* ---------- Permisos (mismas reglas que la API) ---------- */

// Perfil de proveedor del usuario (o null)
export const perfilDeUsuario = (userId: string) =>
    proveedorModel.findOne({ usuario: userId, isDeleted: { $ne: true } });

/*
 * Perfil de proveedor que el usuario puede editar: el suyo, o cualquiera si es admin.
 * 'not-found' | 'forbidden' | documento
 */
export const proveedorEditable = async (id: string, user: CurrentUser) => {
    if (!validId(id)) return 'not-found' as const;
    const proveedor = await proveedorModel.findOne({ _id: id, isDeleted: { $ne: true } });
    if (!proveedor) return 'not-found' as const;
    if (user.rol !== 'admin' && String(proveedor.usuario) !== user.id) return 'forbidden' as const;
    return proveedor;
};

// Servicio que el usuario puede editar: el de su perfil, o cualquiera si es admin
export const servicioEditable = async (id: string, user: CurrentUser) => {
    if (!validId(id)) return 'not-found' as const;
    const servicio = await servicioModel
        .findOne({ _id: id, isDeleted: { $ne: true } })
        .populate<{ proveedor: { _id: unknown; usuario: unknown; isDeleted?: boolean } | null }>('proveedor', 'usuario isDeleted');
    if (!servicio || !servicio.proveedor) return 'not-found' as const;
    if (user.rol !== 'admin' && String(servicio.proveedor.usuario) !== user.id) return 'forbidden' as const;
    return servicio;
};
