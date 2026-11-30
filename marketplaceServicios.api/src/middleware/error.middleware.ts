// middleware/error.middleware.ts
import { Request, Response, NextFunction } from 'express'
import { httpStatus } from '../constants/httpsNumbers'
import { moduleLogger } from '../config/logger'
import { StorageError } from '../services/storage.service'
import multer from 'multer'
import { UploadError, translateMulterError } from './upload.middleware'
import { ExternalServiceError } from '../services/geocode.client'

const log = moduleLogger('error');

export const notFound = (req: Request, res: Response) => {
    res.status(404).json({ error: { message: 'Ruta no encontrada' } })
};

// Loguea el error completo (stack + reqId). La respuesta nunca incluye el stack.
export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
    // Errores del almacenamiento: status propio (503 sin configurar, 502 fallo del proveedor, 400 input)
    if (err instanceof StorageError) {
        log.warn({ err, reqId: req.id, method: req.method, code: err.code }, `Error de almacenamiento: ${err.message}`)
        res.status(err.status).json({ error: { message: err.message, code: err.code, requestId: req.id } })
        return;
    }

    // Servicio externo (geocoder): 503 caído/timeout, 502 respuesta inválida. Sin stack ni detalles del proveedor
    if (err instanceof ExternalServiceError) {
        log.warn({ reqId: req.id, method: req.method, code: err.code, service: err.service, status: err.status }, `Servicio externo falló: ${err.message}`)
        res.status(err.status).json({ error: { message: err.message, code: err.code, requestId: req.id } })
        return;
    }

    // Subidas: errores de multer (límites) y de validación del archivo → 400/413/422, nunca 500
    if (err instanceof multer.MulterError) {
        const { status, code, message } = translateMulterError(err)
        log.warn({ reqId: req.id, method: req.method, code, multerCode: err.code }, `Subida rechazada: ${message}`)
        res.status(status).json({ error: { message, code, requestId: req.id } })
        return;
    }

    if (err instanceof UploadError) {
        log.warn({ reqId: req.id, method: req.method, code: err.code }, `Subida rechazada: ${err.message}`)
        res.status(err.status).json({ error: { message: err.message, code: err.code, requestId: req.id } })
        return;
    }

    log.error({ err, reqId: req.id, method: req.method }, `Error no controlado: ${err?.message ?? err}`)

    if (err.code === 11000) {
        res.status(409).json({ error: { message: 'Registro duplicado' } })
        return;
    }

    if (err.name === 'CastError') {
        res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Id con formato invalido' } })
        return;
    }

    // requestId para que el cliente pueda reportar el error y encontrarlo en los logs
    res.status(500).json({ error: { message: 'Error interno del servidor', requestId: req.id } })
};
