import { randomUUID } from 'crypto';
import path from 'path';
import { Types } from 'mongoose';
import fileModel from '../models/File.model';
import { upload, getSignedUrl, deleteObject, StorageError } from './storage.service';
import { detectImageType } from '../utils/image-signature';
import { UploadError } from '../middleware/upload.middleware';
import { PHOTO_URL_TTL_SECONDS } from '../constants/uploads';
import { moduleLogger } from '../config/logger';

/*
 * Fotos de trabajos del proveedor.
 * Diseño: PRIVADAS en el bucket y PÚBLICAS para lectura en el catálogo vía URL firmada
 * de corta duración (PHOTO_URL_TTL_SECONDS). La escritura (subir/borrar) siempre requiere
 * JWT y ser dueño del proveedor o admin.
 */

const log = moduleLogger('files');

type FileLike = {
    _id: unknown;
    key: string;
    originalName: string;
    mimeType: string;
    size: number;
    owner: unknown;
    supplier: unknown;
    createdAt?: Date;
};

export interface FileDto {
    _id: string;
    originalName: string;
    mimeType: string;
    size: number;
    owner: string;
    supplier: string;
    createdAt?: Date;
    url: string | null; // null si el storage no está configurado o falló la firma
}

// La key no se expone: el cliente solo necesita la URL
const toDto = (file: FileLike, url: string | null): FileDto => {
    const dto: FileDto = {
        _id: String(file._id),
        originalName: file.originalName,
        mimeType: file.mimeType,
        size: file.size,
        owner: String(file.owner),
        supplier: String(file.supplier),
        url
    };
    if (file.createdAt) dto.createdAt = file.createdAt;
    return dto;
};

// Una URL que no se puede firmar no debe tumbar el GET del proveedor
const signedUrlOrNull = async (key: string): Promise<string | null> => {
    try {
        return await getSignedUrl(key, PHOTO_URL_TTL_SECONDS);
    } catch (err) {
        if (!(err instanceof StorageError)) throw err;
        return null;
    }
};

// Nombre original solo como metadato: sin rutas, sin caracteres de control, máx. 255
const sanitizeOriginalName = (name: string | undefined) => {
    const base = path.basename(String(name ?? '').replace(/\\/g, '/'));
    const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
    return clean || 'archivo';
};

export const listSupplierPhotos = async (supplierId: string | Types.ObjectId): Promise<FileDto[]> => {
    const files = await fileModel
        .find({ supplier: supplierId, isDeleted: { $ne: true } })
        .sort({ createdAt: -1 })
        .lean();
    return Promise.all(files.map(async (f) => toDto(f, await signedUrlOrNull(f.key))));
};

export const createSupplierPhoto = async (params: {
    supplierId: string;
    ownerId: string;
    // Solo lo necesario: así también lo usa el seed (sin multer)
    file: Pick<Express.Multer.File, 'buffer' | 'originalname'>;
}): Promise<FileDto> => {
    const { supplierId, ownerId, file } = params;

    // Tipo real por magic bytes; el mimetype del cliente se ignora
    const detected = detectImageType(file.buffer);
    if (!detected) {
        throw new UploadError('INVALID_FILE_TYPE', 'Solo se permiten imágenes JPEG, PNG o WEBP', 422);
    }

    const key = `suppliers/${supplierId}/${randomUUID()}.${detected.ext}`;
    const { size } = await upload(file.buffer, key, detected.mime);

    let doc;
    try {
        doc = await fileModel.create({
            key,
            originalName: sanitizeOriginalName(file.originalname),
            mimeType: detected.mime,
            size,
            owner: ownerId,
            supplier: supplierId
        });
    } catch (err) {
        // Sin metadatos el objeto quedaría huérfano: se intenta borrar
        await deleteObject(key).catch((cleanupErr) => {
            log.warn({ err: cleanupErr }, 'No se pudo borrar el objeto tras fallar el guardado de metadatos');
        });
        throw err;
    }

    log.info({ fileId: String(doc._id), supplierId, size, mimeType: detected.mime }, 'Foto de proveedor subida');
    return toDto(doc, await signedUrlOrNull(key));
};

// Borra primero el objeto del storage; si falla, el registro queda intacto (sin huérfanos silenciosos)
export const deleteFile = async (file: { _id: unknown; key: string }, supplierId: string) => {
    await deleteObject(file.key);
    await fileModel.updateOne({ _id: file._id }, { isDeleted: true });
    log.info({ fileId: String(file._id), supplierId }, 'Archivo eliminado');
};
