import { Request, Response, NextFunction } from 'express';
import proveedorModel from '../models/Proveedor.model';
import fileModel from '../models/File.model';
import { httpStatus } from '../constants/httpsNumbers';
import { DOWNLOAD_URL_TTL_SECONDS, UPLOAD_FIELD_NAME } from '../constants/uploads';
import { UploadError } from '../middleware/upload.middleware';
import { createSupplierPhoto, deleteFile } from '../services/files.service';
import { getSignedUrl } from '../services/storage.service';

/*
 * Los errores de archivo/storage (UploadError, MulterError, StorageError) se pasan a
 * next() y los traduce el errorHandler a { error: { message, code } }.
 */

// POST /suppliers/:id/photos  (authentication + requireProveedorOwnerOrAdmin + uploadSingleFile)
export const subirFotoProveedor = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const supplierId = String(req.params.id);

        // requireProveedorOwnerOrAdmin deja pasar al admin sin revisar que exista
        const proveedor = await proveedorModel.findOne({ _id: supplierId, isDeleted: { $ne: true } }).select('_id');
        if (!proveedor) {
            res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Proveedor no encontrado' } });
            return;
        }

        if (!req.file || req.file.size === 0) {
            throw new UploadError('FILE_REQUIRED', `Falta el archivo en el campo "${UPLOAD_FIELD_NAME}"`, 400);
        }

        const foto = await createSupplierPhoto({ supplierId, ownerId: req.user!.id, file: req.file });
        res.status(httpStatus.OBJECT_CREATED).json(foto);
    } catch (err) {
        next(err);
    }
};

// GET /files/:id/download  (público, igual que las fotos del catálogo) → 302 a URL firmada corta
export const descargarArchivo = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const file = await fileModel
            .findOne({ _id: req.params.id, isDeleted: { $ne: true } })
            .populate<{ supplier: { isDeleted?: boolean } | null }>('supplier', 'isDeleted')
            .select('key supplier');

        if (!file || !file.supplier || file.supplier.isDeleted) {
            res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Archivo no encontrado' } });
            return;
        }

        const url = await getSignedUrl(file.key, DOWNLOAD_URL_TTL_SECONDS);
        res.set('Cache-Control', 'no-store');
        res.redirect(302, url);
    } catch (err) {
        next(err);
    }
};

// DELETE /files/:id  (authentication + requireFileOwnerOrAdmin) → borra storage + marca isDeleted
export const eliminarArchivo = async (_req: Request, res: Response, next: NextFunction) => {
    try {
        const file = res.locals.file as { _id: unknown; key: string; supplier: { _id: unknown } };
        await deleteFile(file, String(file.supplier._id));
        res.status(httpStatus.Object_ELIMINATED).send();
    } catch (err) {
        next(err);
    }
};
