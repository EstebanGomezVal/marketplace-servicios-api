import { Router } from 'express';
import { descargarArchivo, eliminarArchivo } from '../controllers/files.controller';
import { authentication } from '../middleware/auth.middleware';
import { requireFileOwnerOrAdmin } from '../middleware/ownership';
import { validate } from '../middleware/data.middleware';
import { idParamSchema } from '../schemas/common.schema';

const router = Router();

/**
 * @openapi
 * /files/{id}/download:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   get:
 *     tags: [Archivos]
 *     summary: Descargar archivo (público; redirect a URL firmada)
 *     description: "Responde 302 a una URL firmada de 60 s del bucket privado. Ábrelo en el navegador; \"Try it out\" no sigue redirects a otro dominio."
 *     responses:
 *       302:
 *         description: Redirección a la URL firmada
 *         headers:
 *           Location: { schema: { type: string, format: uri } }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       502: { $ref: '#/components/responses/StorageFailed' }
 *       503: { $ref: '#/components/responses/StorageNotConfigured' }
 */
router.get('/:id/download', validate('params', idParamSchema), descargarArchivo);

/**
 * @openapi
 * /files/{id}:
 *   parameters:
 *     - $ref: '#/components/parameters/IdParam'
 *   delete:
 *     tags: [Archivos]
 *     summary: Eliminar archivo (dueño del proveedor o admin)
 *     description: "Borra el objeto del storage y marca el registro como eliminado. Si el storage falla (502) el registro no se toca."
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       204: { description: "Eliminado" }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       502: { $ref: '#/components/responses/StorageFailed' }
 *       503: { $ref: '#/components/responses/StorageNotConfigured' }
 */
router.delete('/:id', authentication, validate('params', idParamSchema), requireFileOwnerOrAdmin, eliminarArchivo);

export default router;
