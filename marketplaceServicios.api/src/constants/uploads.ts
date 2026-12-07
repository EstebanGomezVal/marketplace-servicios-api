/*
 * Límites de subida de archivos: ÚNICO lugar donde se definen.
 *  - MAX_FILE_SIZE_BYTES se puede sobreescribir por env (entero > 0); por defecto 2 MB.
 *  - Los tipos permitidos son fijos: el contenido se valida por magic bytes
 *    (src/utils/image-signature.ts), no por el mimetype/extensión que manda el cliente.
 */

const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2097152

const parsePositiveInt = (raw: string | undefined, fallback: number) => {
    const n = Number(raw?.trim());
    return Number.isInteger(n) && n > 0 ? n : fallback;
};

export const MAX_FILE_SIZE_BYTES = parsePositiveInt(process.env.MAX_FILE_SIZE_BYTES, DEFAULT_MAX_FILE_SIZE_BYTES);

// mimeType → extensión con la que se guarda en el storage
export const ALLOWED_IMAGE_TYPES = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
} as const;

export type AllowedImageMime = keyof typeof ALLOWED_IMAGE_TYPES;

export const ALLOWED_IMAGE_MIMES = Object.keys(ALLOWED_IMAGE_TYPES) as AllowedImageMime[];

// Campo multipart esperado
export const UPLOAD_FIELD_NAME = 'file';

// Fotos privadas: se leen con URL firmada
export const PHOTO_URL_TTL_SECONDS = 15 * 60;     // URLs incluidas en GET /suppliers/:id y en la respuesta de subida
export const DOWNLOAD_URL_TTL_SECONDS = 60;       // redirect de GET /files/:id/download
