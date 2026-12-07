import express, { Router } from 'express';
import {
    redirectToServices,
    listServicesView,
    serviceDetailView,
    requestServiceSubmit,
    myRequestsView,
    changeBookingStatusSubmit,
    editBookingForm,
    editBookingSubmit,
    deleteBookingSubmit,
    createReviewSubmit
} from '../controllers/views.controller';
import {
    newServiceForm,
    newServiceSubmit,
    editServiceForm,
    editServiceSubmit,
    toggleServiceSubmit,
    deleteServiceSubmit
} from '../controllers/service-views.controller';
import {
    suppliersListView,
    supplierDetailView,
    providerPanelView,
    newProfileForm,
    newProfileSubmit,
    editProfileForm,
    editProfileSubmit,
    deleteProfileSubmit,
    uploadPhotoSubmit,
    deletePhotoSubmit,
    geocodeSubmit
} from '../controllers/supplier-views.controller';
import { editReviewForm, editReviewSubmit, deleteReviewSubmit } from '../controllers/review-views.controller';
import { accountView, accountSubmit, deleteAccountSubmit } from '../controllers/profile-views.controller';
import { adminView, changeRoleSubmit, deleteUserSubmit } from '../controllers/admin-views.controller';
import {
    loginForm,
    loginSubmit,
    registerForm,
    registerSubmit,
    logoutSubmit
} from '../controllers/auth-views.controller';
import {
    verifyEmailPage,
    resendVerificationSubmit,
    forgotPasswordForm,
    forgotPasswordSubmit,
    resetPasswordForm,
    resetPasswordSubmit
} from '../controllers/account-views.controller';
import { loadUser, redirectIfAuthenticated, requireViewAuth } from '../middleware/view-session.middleware';
import { loadAviso, requireViewRole } from '../controllers/view-helpers';
import { isGoogleEnabled } from '../config/passport';

/*
 * Rutas HTML (Handlebars). Quién puede qué (mismas reglas que la API):
 *
 *  Público          /servicios, /servicios/:id, /proveedores, /proveedores/:id
 *  Con sesión       /mis-solicitudes, /mi-cuenta, acciones sobre solicitudes propias
 *  cliente | admin  solicitar servicios, calificar solicitudes completadas (correo verificado)
 *  proveedor        /panel, su perfil, sus servicios, sus fotos, su ubicación
 *  proveedor | admin /servicios/nuevo, /proveedores/nuevo (el admin elige el proveedor)
 *  admin            /admin (usuarios, roles, todo el catálogo, moderación de reseñas)
 *
 * Los permisos finos (dueño o admin) se revisan en cada controlador.
 */

const router = Router();

// Solo afecta a las rutas HTML: formularios y sesión por cookie
router.use(express.urlencoded({ extended: false }));
router.use(loadUser);
router.use(loadAviso);
router.use((req, res, next) => {
    res.locals.googleEnabled = isGoogleEnabled();
    res.locals.currentPath = req.path; // para volver tras "Reenviar correo"
    next();
});

const auth = requireViewAuth;
const proveedorOAdmin = [auth, requireViewRole('proveedor', 'admin')];

/* ---------- Catálogo ---------- */
router.get('/', redirectToServices);
router.get('/servicios', listServicesView);
router.get('/servicios/nuevo', ...proveedorOAdmin, newServiceForm);
router.post('/servicios/nuevo', ...proveedorOAdmin, newServiceSubmit);
router.get('/servicios/:id', serviceDetailView);
router.get('/servicios/:id/editar', ...proveedorOAdmin, editServiceForm);
router.post('/servicios/:id/editar', ...proveedorOAdmin, editServiceSubmit);
router.post('/servicios/:id/estado', ...proveedorOAdmin, toggleServiceSubmit);
router.post('/servicios/:id/eliminar', ...proveedorOAdmin, deleteServiceSubmit);
// La sesión se revisa dentro: sin sesión redirige a /login?next=/servicios/:id
router.post('/servicios/:id/solicitar', requestServiceSubmit);

/* ---------- Proveedores ---------- */
router.get('/proveedores', suppliersListView);
router.get('/proveedores/nuevo', ...proveedorOAdmin, newProfileForm);
router.post('/proveedores/nuevo', ...proveedorOAdmin, newProfileSubmit);
router.get('/proveedores/:id', supplierDetailView);
router.get('/proveedores/:id/editar', ...proveedorOAdmin, editProfileForm);
router.post('/proveedores/:id/editar', ...proveedorOAdmin, editProfileSubmit);
router.post('/proveedores/:id/eliminar', ...proveedorOAdmin, deleteProfileSubmit);
router.post('/proveedores/:id/fotos', ...proveedorOAdmin, uploadPhotoSubmit);
router.post('/proveedores/:id/ubicacion', ...proveedorOAdmin, geocodeSubmit);
router.post('/fotos/:id/eliminar', ...proveedorOAdmin, deletePhotoSubmit);
router.get('/panel', ...proveedorOAdmin, providerPanelView);

/* ---------- Solicitudes y reseñas ---------- */
router.get('/mis-solicitudes', auth, myRequestsView);
router.post('/solicitudes/:id/estado', auth, changeBookingStatusSubmit);
router.get('/solicitudes/:id/editar', auth, editBookingForm);
router.post('/solicitudes/:id/editar', auth, editBookingSubmit);
router.post('/solicitudes/:id/eliminar', auth, deleteBookingSubmit);
router.post('/solicitudes/:id/resena', auth, createReviewSubmit);
router.get('/resenas/:id/editar', auth, editReviewForm);
router.post('/resenas/:id/editar', auth, editReviewSubmit);
router.post('/resenas/:id/eliminar', auth, deleteReviewSubmit);

/* ---------- Cuenta ---------- */
router.get('/mi-cuenta', auth, accountView);
router.post('/mi-cuenta', auth, accountSubmit);
router.post('/mi-cuenta/eliminar', auth, deleteAccountSubmit);

/* ---------- Admin ---------- */
router.get('/admin', auth, requireViewRole('admin'), adminView);
router.post('/admin/usuarios/:id/rol', auth, requireViewRole('admin'), changeRoleSubmit);
router.post('/admin/usuarios/:id/eliminar', auth, requireViewRole('admin'), deleteUserSubmit);

/* ---------- Auth ---------- */
router.get('/login', redirectIfAuthenticated, loginForm);
router.post('/login', loginSubmit);
router.get('/registro', redirectIfAuthenticated, registerForm);
router.post('/registro', registerSubmit);
router.post('/logout', logoutSubmit);

// Verificación de correo y recuperación de contraseña (enlaces de los correos)
router.get('/verificar-email', verifyEmailPage);
router.post('/reenviar-verificacion', requireViewAuth, resendVerificationSubmit);
router.get('/olvide-password', redirectIfAuthenticated, forgotPasswordForm);
router.post('/olvide-password', forgotPasswordSubmit);
router.get('/restablecer-password', resetPasswordForm);
router.post('/restablecer-password', resetPasswordSubmit);

export default router;
