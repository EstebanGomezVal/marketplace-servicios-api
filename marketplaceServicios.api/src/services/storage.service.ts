import {
    S3Client,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
    type S3ClientConfig
} from '@aws-sdk/client-s3';
import { getSignedUrl as presign } from '@aws-sdk/s3-request-presigner';
import { moduleLogger } from '../config/logger';

/*
 * Almacenamiento de objetos (Amazon S3 o Cloudflare R2, API compatible con S3).
 *  - Único lugar de la app donde se crea el cliente S3.
 *  - Config solo por env: AWS_REGION, S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
 *    S3_ENDPOINT (opcional, R2/MinIO) y S3_FORCE_PATH_STYLE (opcional).
 *  - Bucket privado: no se envía ACL; el acceso de lectura es por URL firmada.
 *  - Sin configuración el server arranca igual; cada operación lanza StorageError
 *    (code STORAGE_NOT_CONFIGURED, status 503) que el errorHandler traduce.
 */

const log = moduleLogger('storage');

const MAX_SIGNED_URL_SECONDS = 7 * 24 * 60 * 60; // límite de SigV4

export type StorageErrorCode =
    | 'STORAGE_NOT_CONFIGURED'
    | 'STORAGE_INVALID_INPUT'
    | 'STORAGE_OPERATION_FAILED';

export class StorageError extends Error {
    readonly code: StorageErrorCode;
    readonly status: number;

    constructor(code: StorageErrorCode, message: string, status: number, options?: { cause?: unknown }) {
        super(message, options);
        this.name = 'StorageError';
        this.code = code;
        this.status = status;
    }
}

/* ---------- Configuración ---------- */

interface StorageConfig {
    bucket: string;
    clientConfig: S3ClientConfig;
}

const env = (name: string) => process.env[name]?.trim() || undefined;

const REQUIRED_VARS = ['S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const;

// Variables que faltan (AWS_REGION solo es obligatoria sin S3_ENDPOINT; con R2 se usa "auto")
const missingVars = (): string[] => {
    const missing: string[] = REQUIRED_VARS.filter((v) => !env(v));
    if (!env('AWS_REGION') && !env('S3_ENDPOINT')) missing.unshift('AWS_REGION');
    return missing;
};

const readConfig = (): StorageConfig | null => {
    if (missingVars().length > 0) return null;

    const endpoint = env('S3_ENDPOINT');
    const clientConfig: S3ClientConfig = {
        region: env('AWS_REGION') ?? 'auto',
        credentials: {
            accessKeyId: env('AWS_ACCESS_KEY_ID') as string,
            secretAccessKey: env('AWS_SECRET_ACCESS_KEY') as string
        },
        forcePathStyle: env('S3_FORCE_PATH_STYLE')?.toLowerCase() === 'true'
    };
    if (endpoint) clientConfig.endpoint = endpoint;

    return { bucket: env('S3_BUCKET') as string, clientConfig };
};

export const isStorageConfigured = () => missingVars().length === 0;

// Aviso al cargar el módulo (no detiene el arranque). dotenv ya corrió en index.ts.
if (!isStorageConfigured()) {
    log.warn({ missing: missingVars() }, 'Almacenamiento desactivado: faltan variables de entorno');
}

/* ---------- Cliente (perezoso, uno solo) ---------- */

let cached: { client: S3Client; bucket: string } | null = null;

const getClient = () => {
    if (cached) return cached;
    const config = readConfig();
    if (!config) {
        throw new StorageError(
            'STORAGE_NOT_CONFIGURED',
            'El almacenamiento de archivos no está configurado',
            503
        );
    }
    cached = { client: new S3Client(config.clientConfig), bucket: config.bucket };
    return cached;
};

/* ---------- Validaciones ---------- */

const assertKey = (key: string) => {
    if (
        typeof key !== 'string' ||
        key.length === 0 ||
        key.length > 1024 ||
        key.startsWith('/') ||
        key.split('/').some((part) => part === '..' || part === '.') ||
        /[\u0000-\u001f\u007f\\]/.test(key)
    ) {
        throw new StorageError('STORAGE_INVALID_INPUT', 'Key de objeto inválida', 400);
    }
};

// Las keys pueden tener datos del usuario: en logs solo se muestra el prefijo
const keyForLog = (key: string) => {
    const slash = key.lastIndexOf('/');
    return slash === -1 ? '[key]' : `${key.slice(0, slash)}/…`;
};

const wrapFailure = (op: string, key: string, err: unknown): never => {
    log.error({ err, op, key: keyForLog(key) }, `Falló la operación de almacenamiento (${op})`);
    throw new StorageError(
        'STORAGE_OPERATION_FAILED',
        'No se pudo completar la operación de almacenamiento',
        502,
        { cause: err }
    );
};

/* ---------- API pública ---------- */

export const upload = async (
    buffer: Buffer,
    key: string,
    contentType: string
): Promise<{ key: string; size: number }> => {
    const { client, bucket } = getClient();
    assertKey(key);
    if (!Buffer.isBuffer(buffer)) {
        throw new StorageError('STORAGE_INVALID_INPUT', 'El contenido debe ser un Buffer', 400);
    }
    if (typeof contentType !== 'string' || !contentType.trim()) {
        throw new StorageError('STORAGE_INVALID_INPUT', 'contentType es obligatorio', 400);
    }

    try {
        await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: buffer,
            ContentType: contentType,
            ContentLength: buffer.length
        }));
    } catch (err) {
        wrapFailure('upload', key, err);
    }

    log.info({ key: keyForLog(key), size: buffer.length }, 'Objeto subido');
    return { key, size: buffer.length };
};

export const getSignedUrl = async (key: string, expiresSeconds: number): Promise<string> => {
    const { client, bucket } = getClient();
    assertKey(key);
    if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1 || expiresSeconds > MAX_SIGNED_URL_SECONDS) {
        throw new StorageError(
            'STORAGE_INVALID_INPUT',
            `expiresSeconds debe ser un entero entre 1 y ${MAX_SIGNED_URL_SECONDS}`,
            400
        );
    }

    try {
        // No se loguea la URL: lleva la firma
        return await presign(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
            expiresIn: expiresSeconds
        });
    } catch (err) {
        return wrapFailure('getSignedUrl', key, err);
    }
};

export const deleteObject = async (key: string): Promise<void> => {
    const { client, bucket } = getClient();
    assertKey(key);

    try {
        // S3 responde éxito aunque la key no exista (idempotente)
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    } catch (err) {
        wrapFailure('deleteObject', key, err);
    }

    log.info({ key: keyForLog(key) }, 'Objeto eliminado');
};
