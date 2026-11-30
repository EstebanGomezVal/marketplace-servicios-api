import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { MAX_FILE_SIZE_BYTES, UPLOAD_FIELD_NAME } from '../constants/uploads';

/*
 * Subida de un único archivo en memoria (multer memoryStorage): el binario queda en
 * req.file.buffer y nunca toca el disco del servidor. El tipo real se valida después
 * por magic bytes en el controlador.
 * Cualquier error se convierte en UploadError o MulterError, que traduce el errorHandler.
 */

export type UploadErrorCode = 'FILE_TOO_LARGE' | 'INVALID_FILE_TYPE' | 'FILE_REQUIRED' | 'INVALID_UPLOAD';

export class UploadError extends Error {
    readonly code: UploadErrorCode;
    readonly status: number;

    constructor(code: UploadErrorCode, message: string, status: number) {
        super(message);
        this.name = 'UploadError';
        this.code = code;
        this.status = status;
    }
}

const upload = multer({
    storage: multer.memoryStorage(),
    defParamCharset: 'utf8', // nombres con acentos
    limits: {
        fileSize: MAX_FILE_SIZE_BYTES,
        files: 1,
        fields: 5,
        parts: 6,
        fieldSize: 1024
    }
}).single(UPLOAD_FIELD_NAME);

export const uploadSingleFile = (req: Request, res: Response, next: NextFunction) => {
    upload(req, res, (err: unknown) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) return next(err);
        // Multipart mal formado (busboy): "Unexpected end of form", boundary inválido…
        next(new UploadError('INVALID_UPLOAD', 'El cuerpo multipart no es válido', 400));
    });
};

// MulterError → respuesta { status, code, message }
export const translateMulterError = (err: multer.MulterError) => {
    switch (err.code) {
        case 'LIMIT_FILE_SIZE':
            return { status: 413, code: 'FILE_TOO_LARGE', message: `El archivo supera el máximo de ${MAX_FILE_SIZE_BYTES} bytes` };
        case 'LIMIT_UNEXPECTED_FILE':
        case 'LIMIT_FILE_COUNT':
            return { status: 400, code: 'FILE_REQUIRED', message: `Envía exactamente un archivo en el campo "${UPLOAD_FIELD_NAME}"` };
        default:
            return { status: 400, code: 'INVALID_UPLOAD', message: 'La petición multipart excede los límites permitidos' };
    }
};
