import { ALLOWED_IMAGE_TYPES, type AllowedImageMime } from '../constants/uploads';

/*
 * Detecta el tipo real de una imagen por sus magic bytes (equivalente a file-type,
 * limitado a los formatos permitidos). Ignora el mimetype y la extensión del cliente.
 *   JPEG: FF D8 FF
 *   PNG:  89 50 4E 47 0D 0A 1A 0A
 *   WEBP: "RIFF" <4 bytes de tamaño> "WEBP"
 */

const startsWith = (buf: Buffer, bytes: number[], offset = 0) =>
    buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

export interface DetectedImage {
    mime: AllowedImageMime;
    ext: (typeof ALLOWED_IMAGE_TYPES)[AllowedImageMime];
}

export const detectImageType = (buf: Buffer): DetectedImage | null => {
    if (startsWith(buf, [0xff, 0xd8, 0xff])) {
        return { mime: 'image/jpeg', ext: ALLOWED_IMAGE_TYPES['image/jpeg'] };
    }
    if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
        return { mime: 'image/png', ext: ALLOWED_IMAGE_TYPES['image/png'] };
    }
    if (startsWith(buf, ascii('RIFF')) && startsWith(buf, ascii('WEBP'), 8)) {
        return { mime: 'image/webp', ext: ALLOWED_IMAGE_TYPES['image/webp'] };
    }
    return null;
};
