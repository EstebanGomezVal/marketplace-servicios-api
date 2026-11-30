import { Router } from 'express';
import {
  obtenerProveedores,
  obtenerProveedorPorId,
  crearProveedor,
  actualizarProveedor,
  eliminarProveedor
} from '../controllers/suppliers.controller';
import { allowRole, authentication } from '../middleware/auth.middleware';
import { requireProveedorOwnerOrAdmin } from '../middleware/ownership';
import { validate } from '../middleware/data.middleware';
import { provedoorSchema } from '../schemas/Proveedor.schema'; // ajusta
import { idParamSchema } from '../schemas/common.schema';
import { uploadSingleFile } from '../middleware/upload.middleware';
import { subirFotoProveedor } from '../controllers/files.controller';
import { geocodificarProveedor } from '../controllers/suppliers.controller';
import { geocodeSupplierSchema } from '../schemas/Geocode.schema';

const router = Router();

/**
 * @openapi
 * /suppliers:
 *   get:
 *     tags: [Proveedores]
 *     summary: Listar proveedores (público)
 *     responses:
 *       200:
 *         description: "Proveedores no eliminados, con su usuario"
 *         content:
 *           application/json:
 *             schema: { type: array, items: { $ref: '#/components/schemas/Proveedor' } }
 *       500: { $ref: '#/components/responses/ServerError' }
 *   post:
 *     tags: [Proveedores]
 *     summary: Crear perfil de proveedor (proveedor | admin)
 *     description: "Para rol proveedor el `usuario` sale del token. Un usuario solo puede tener un perfil."
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ProveedorInput' }
 *     responses:
 *       201:
 *         description: Perfil creado
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Proveedor' }
 *       400: { description: "Falta `usuario` (admin) u otro error", content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/ValidationFailed' }
 *       409: { description: "Este usuario ya tiene un perfil de proveedor", content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 */
router.get('/', obtenerProveedores);
/**
 * @openapi
 * /suppliers/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Proveedores]
 *     summary: Ver proveedor (público)
 *     responses:
 *       200:
 *         description: Proveedor
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Proveedor' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *   put:
 *     tags: [Proveedores]
 *     summary: Actualizar perfil (dueño o admin)
 *     description: "Todos los campos opcionales. `usuario` no se puede cambiar."
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ProveedorInput' }
 *     responses:
 *       200:
 *         description: Perfil actualizado
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Proveedor' }
 *       400: { description: "Error al actualizar", content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { description: "No eres el dueño", content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 *       404: { description: "No encontrado o datos inválidos (validate)", content: { application/json: { schema: { oneOf: [{ $ref: '#/components/schemas/Error' }, { $ref: '#/components/schemas/ValidationError' }] } } } }
 *   delete:
 *     tags: [Proveedores]
 *     summary: "Eliminar perfil (dueño o admin; soft delete, también sus servicios)"
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       204: { description: "Eliminado" }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { description: "No eres el dueño", content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } } }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/ServerError' }
 */
router.get('/:id', obtenerProveedorPorId);

router.post(
  '/',
  authentication,
  allowRole('proveedor', 'admin'),
  validate('body', provedoorSchema),
  crearProveedor
);

router.put(
  '/:id',
  authentication,
  requireProveedorOwnerOrAdmin,
  validate('body', provedoorSchema.partial()), // o un update schema
  actualizarProveedor
);

router.delete('/:id', authentication, requireProveedorOwnerOrAdmin, eliminarProveedor);

/**
 * @openapi
 * /suppliers/{id}/photos:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   post:
 *     tags: [Proveedores, Archivos]
 *     summary: Subir foto de trabajo (dueño del proveedor o admin)
 *     description: |
 *       multipart/form-data con un único archivo en el campo `file`. Máx. `MAX_FILE_SIZE_BYTES` (2 MB por defecto).
 *       El tipo se valida por magic bytes (JPEG, PNG o WEBP), no por la extensión ni el Content-Type del cliente.
 *       Se guarda en el bucket privado con un nombre `uuid.ext`; la respuesta trae una URL firmada de 15 min.
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file]
 *             properties:
 *               file: { type: string, format: binary, description: "Imagen JPEG, PNG o WEBP; máx. 2097152 bytes (MAX_FILE_SIZE_BYTES)" }
 *           encoding:
 *             file: { contentType: 'image/jpeg, image/png, image/webp' }
 *     responses:
 *       201:
 *         description: Foto subida
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/File' }
 *       400: { $ref: '#/components/responses/FileRequired' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { description: "Proveedor no encontrado o id inválido (validate)", content: { application/json: { schema: { oneOf: [{ $ref: '#/components/schemas/Error' }, { $ref: '#/components/schemas/ValidationError' }] } } } }
 *       413: { $ref: '#/components/responses/FileTooLarge' }
 *       422: { $ref: '#/components/responses/InvalidFileType' }
 *       502: { $ref: '#/components/responses/StorageFailed' }
 *       503: { $ref: '#/components/responses/StorageNotConfigured' }
 */
/**
 * @openapi
 * /suppliers/{id}/geocode:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   post:
 *     tags: [Proveedores]
 *     summary: Geocodificar ubicación del proveedor (dueño o admin)
 *     description: |
 *       Llama a Nominatim (OpenStreetMap) y guarda `ubicacion` { lat, lng, displayName, query, geocodedAt }.
 *       Texto a buscar: `query` del body o, si no viene, "primera zonaCobertura, ciudad del usuario".
 *       Timeout: `EXTERNAL_SERVICE_TIMEOUT_MS` (5000 ms por defecto).
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               query: { type: string, minLength: 3, maxLength: 200, example: 'Zapopan, Jalisco' }
 *     responses:
 *       200:
 *         description: Proveedor con `ubicacion` actualizada
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Proveedor' }
 *       400: { description: "`code: GEOCODE_QUERY_REQUIRED`: sin query, zona ni ciudad", content: { application/json: { schema: { $ref: '#/components/schemas/ErrorWithCode' } } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { description: "Proveedor no encontrado o datos inválidos (validate)", content: { application/json: { schema: { oneOf: [{ $ref: '#/components/schemas/Error' }, { $ref: '#/components/schemas/ValidationError' }] } } } }
 *       422: { description: "`code: GEOCODE_NO_RESULTS`: el geocoder no encontró la ubicación", content: { application/json: { schema: { $ref: '#/components/schemas/ErrorWithCode' } } } }
 *       502: { $ref: '#/components/responses/ExternalServiceInvalid' }
 *       503: { $ref: '#/components/responses/ExternalServiceUnavailable' }
 */
router.post(
  '/:id/geocode',
  authentication,
  validate('params', idParamSchema),
  requireProveedorOwnerOrAdmin,
  validate('body', geocodeSupplierSchema),
  geocodificarProveedor
);

router.post(
  '/:id/photos',
  authentication,
  validate('params', idParamSchema),
  requireProveedorOwnerOrAdmin,
  uploadSingleFile,
  subirFotoProveedor
);

export default router;