import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import usuarioModel from '../models/Usuario.model';
import { httpStatus } from '../constants/httpsNumbers';

type Rol = 'cliente' | 'proveedor' | 'admin';

interface JwtPayload {
  id?: string;
  sub?: string;
  rol?: string;
}

// Bearer primero, luego la cookie "token". Compartido con el handshake de Socket.IO.
export const extractToken = (authHeader: string | undefined, cookieToken: string | undefined): string | null => {
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (cookieToken) return cookieToken;
  return null;
};

const getToken = (req: Request): string | null =>
  extractToken(
    req.headers.authorization,
    (req as Request & { cookies?: { token?: string } }).cookies?.token
  );

export type AuthResult =
  | { ok: true; user: { id: string; rol: Rol } }
  | { ok: false; message: string };

/*
 * Validación del JWT compartida por requireAuth (HTTP) y el handshake de Socket.IO.
 * Verifica firma/expiración y que el usuario exista y no esté eliminado.
 * Puede lanzar si falla la base de datos.
 */
export const resolveUserFromToken = async (token: string | null | undefined): Promise<AuthResult> => {
  if (!token) return { ok: false, message: 'Token no proporcionado' };

  const secret = process.env.JWT_SECRET || 'secreto_temporal';
  let payload: JwtPayload;

  try {
    payload = jwt.verify(token, secret) as JwtPayload;
  } catch {
    return { ok: false, message: 'Token inválido o expirado' };
  }

  const userId = payload.id ?? payload.sub;
  if (!userId) return { ok: false, message: 'Token inválido' };

  const usuario = await usuarioModel.findById(userId).select('_id rol isDeleted');

  if (!usuario || usuario.isDeleted) {
    return { ok: false, message: 'Usuario no encontrado o eliminado' };
  }

  return { ok: true, user: { id: String(usuario._id), rol: usuario.rol as Rol } };
};

// requireAuth / authentication
export const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await resolveUserFromToken(getToken(req));

    if (!result.ok) {
      res.status(httpStatus.UNAUTHORIZED).json({
        error: { message: result.message }
      });
      return;
    }

    req.user = result.user;

    next();
  } catch {
    res.status(httpStatus.UNAUTHORIZED).json({
      error: { message: 'Error de autenticación' }
    });
  }
};

// Alias para las rutas que ya importan authentication
export const authentication = requireAuth;

// 403 si req.user.rol no está en la lista
// Nunca responde y llama a next() a la vez
export const allowRoles = (...roles: Rol[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(httpStatus.UNAUTHORIZED).json({
        error: { message: 'No autenticado' }
      });
      return;
    }

    if (!roles.includes(req.user.rol)) {
      res.status(httpStatus.FORBIDDEN).json({
        error: { message: 'No tienes permiso para realizar esta acción' }
      });
      return;
    }

    next();
  };
};

/** Alias compatible con rutas actuales (acepta varios roles) */
export const allowRole = (...roles: string[]) => {
  const normalized = roles
    .map((r) => (r === 'admins' ? 'admin' : r))
    .filter((r): r is Rol => ['cliente', 'proveedor', 'admin'].includes(r));

  return allowRoles(...normalized);
};