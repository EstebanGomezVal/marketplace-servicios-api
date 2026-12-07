import { Request, Response, NextFunction } from 'express';
import { geocode } from '../services/geocode.client';
import type { GeocodeSupplierInput } from '../schemas/Geocode.schema';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import { httpStatus } from '../constants/httpsNumbers';
import { listSupplierPhotos } from '../services/files.service';

export const obtenerProveedores = async (_req: Request, res: Response) => {
  try {
    const proveedores = await proveedorModel
      .find({ isDeleted: { $ne: true } })
      .populate('usuario', 'nombre apellido correo telefono ciudad fotoPerfil rol');

    res.status(httpStatus.SUCCESFUL).json(proveedores);
  } catch {
    res.status(httpStatus.SERVER_ERROR).json({ error: { message: 'Error interno' } });
  }
};

export const obtenerProveedorPorId = async (req: Request, res: Response) => {
  try {
    const proveedor = await proveedorModel
      .findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      .populate('usuario', 'nombre apellido correo telefono ciudad fotoPerfil rol');

    if (!proveedor) {
      res.status(httpStatus.NOT_FOUND).json({
        error: { message: 'Proveedor no encontrado' }
      });
      return;
    }

    // Fotos de trabajos: privadas en el bucket, con URL firmada de 15 min (null si no hay storage)
    const fotos = await listSupplierPhotos(proveedor._id);

    res.status(httpStatus.SUCCESFUL).json({ ...proveedor.toJSON(), fotos });
  } catch {
    res.status(httpStatus.NOT_FOUND).json({
      error: { message: 'Proveedor no encontrado' }
    });
  }
};

// POST /suppliers

export const crearProveedor = async (req: Request, res: Response) => {
  try {
    const data = { ...req.body };

    if (req.user!.rol === 'proveedor') {
      data.usuario = req.user!.id;
    } else if (req.user!.rol === 'admin') {
      if (!data.usuario) {
        res.status(httpStatus.REQUEST_ERROR).json({
          error: { message: 'El campo usuario es obligatorio' }
        });
        return;
      }
    }

    // Evitar duplicado: un usuario solo un perfil proveedor
    const existente = await proveedorModel.findOne({
      usuario: data.usuario,
      isDeleted: { $ne: true }
    });
    if (existente) {
      res.status(httpStatus.CONFLICT).json({
        error: { message: 'Este usuario ya tiene un perfil de proveedor' }
      });
      return;
    }

    const proveedor = await proveedorModel.create(data);
    const populated = await proveedor.populate(
      'usuario',
      'nombre apellido correo telefono ciudad fotoPerfil rol'
    );

    res.status(httpStatus.OBJECT_CREATED).json(populated);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al crear proveedor';
    if (message.includes('duplicate') || message.includes('E11000')) {
      res.status(httpStatus.CONFLICT).json({
        error: { message: 'Este usuario ya tiene un perfil de proveedor' }
      });
      return;
    }
    res.status(httpStatus.REQUEST_ERROR).json({ error: { message } });
  }
};

export const actualizarProveedor = async (req: Request, res: Response) => {
  try {
    const data = { ...req.body };
    // No permitir cambiar el dueño por este endpoint
    delete data.usuario;
    delete data.isDeleted;

    const proveedor = await proveedorModel
      .findOneAndUpdate(
        { _id: req.params.id, isDeleted: { $ne: true } },
        data,
        { new: true, runValidators: true }
      )
      .populate('usuario', 'nombre apellido correo telefono ciudad fotoPerfil rol');

    if (!proveedor) {
      res.status(httpStatus.NOT_FOUND).json({
        error: { message: 'Proveedor no encontrado' }
      });
      return;
    }

    res.status(httpStatus.SUCCESFUL).json(proveedor);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al actualizar';
    res.status(httpStatus.REQUEST_ERROR).json({ error: { message } });
  }
};

// marca servicios del proveedor como eliminados
export const eliminarProveedor = async (req: Request, res: Response) => {
  try {
    const proveedor = await proveedorModel.findOneAndUpdate(
      { _id: req.params.id, isDeleted: { $ne: true } },
      { isDeleted: true },
      { new: true }
    );

    if (!proveedor) {
      res.status(httpStatus.NOT_FOUND).json({
        error: { message: 'Proveedor no encontrado' }
      });
      return;
    }

    await servicioModel.updateMany(
      { proveedor: proveedor._id },
      { isDeleted: true }
    );

    res.status(httpStatus.Object_ELIMINATED).send();
  } catch {
    res.status(httpStatus.SERVER_ERROR).json({ error: { message: 'Error interno' } });
  }
};

// POST /suppliers/:id/geocode  (dueño o admin)
// Geocodifica con Nominatim (geocode.client) y guarda proveedor.ubicacion.
// Texto: body.query, o si no viene "<primera zonaCobertura>, <ciudad del usuario>".
// Fallo del servicio externo → ExternalServiceError → errorHandler (502/503 EXTERNAL_SERVICE_ERROR).
export const geocodificarProveedor = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const proveedor = await proveedorModel
      .findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      .populate<{ usuario: { ciudad?: string } | null }>('usuario', 'ciudad');

    if (!proveedor) {
      res.status(httpStatus.NOT_FOUND).json({ error: { message: 'Proveedor no encontrado' } });
      return;
    }

    const query =
      (req.body as GeocodeSupplierInput)?.query ??
      [proveedor.zonaCobertura?.[0], proveedor.usuario?.ciudad]
        .map((s) => s?.trim())
        .filter(Boolean)
        .join(', ');

    if (!query) {
      res.status(httpStatus.REQUEST_ERROR).json({
        error: {
          message: 'No hay qué geocodificar: envía "query" o registra una zona de cobertura o ciudad',
          code: 'GEOCODE_QUERY_REQUIRED'
        }
      });
      return;
    }

    const result = await geocode(query);
    if (!result) {
      res.status(422).json({
        error: { message: 'No se encontró la ubicación indicada', code: 'GEOCODE_NO_RESULTS' }
      });
      return;
    }

    const actualizado = await proveedorModel
      .findByIdAndUpdate(
        proveedor._id,
        {
          ubicacion: {
            lat: result.lat,
            lng: result.lon,
            displayName: result.displayName,
            query,
            geocodedAt: new Date()
          }
        },
        { new: true, runValidators: true }
      )
      .populate('usuario', 'nombre apellido correo telefono ciudad fotoPerfil rol');

    res.status(httpStatus.SUCCESFUL).json(actualizado);
  } catch (err) {
    next(err);
  }
};
