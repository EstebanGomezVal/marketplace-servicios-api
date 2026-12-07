import { config } from 'dotenv';
config({ quiet: true });

import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { logger } from '../config/logger';
import usuarioModel from '../models/Usuario.model';
import proveedorModel from '../models/Proveedor.model';
import servicioModel from '../models/offering.model';
import bookingModel from '../models/Booking.model';
import fileModel from '../models/File.model';
import reviewModel from '../models/Review.model';
import { isStorageConfigured } from '../services/storage.service';
import { createSupplierPhoto } from '../services/files.service';
import path from 'path';
import { readFile } from 'fs/promises';

/*
 * Datos de prueba para desarrollo / revisión.
 *   npm run seed            (dev, con tsx)
 *   npm run seed:dist       (tras npm run build)
 *
 * - Idempotente: actualiza por correo; correrlo dos veces no duplica nada.
 * - NO borra datos existentes (la base puede ser compartida).
 * - No envía correos (crea los usuarios directamente, no vía /register).
 * - Si S3/R2 está configurado, sube seed/assets/trabajo-ejemplo.png como foto del proveedor.
 * - Se niega a correr con NODE_ENV=production salvo SEED_ALLOW_PRODUCTION=true.
 *
 * Las credenciales están en el README ("Usuarios de prueba"). Mantener ambos en sincronía.
 */

const log = logger.child({ module: 'seed' });

export const SEED_PASSWORD = 'Seed1234!';

type SeedUser = {
    key: 'admin' | 'cliente' | 'proveedor' | 'sinVerificar';
    nombre: string;
    apellido: string;
    correo: string;
    rol: 'cliente' | 'proveedor' | 'admin';
    emailVerified: boolean;
    telefono?: string;
    ciudad?: string;
};

const USERS: SeedUser[] = [
    { key: 'admin', nombre: 'Ada', apellido: 'Admin', correo: 'admin@seed.example.com', rol: 'admin', emailVerified: true, ciudad: 'Guadalajara' },
    { key: 'cliente', nombre: 'Carla', apellido: 'Cliente', correo: 'cliente@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111111', ciudad: 'Guadalajara' },
    { key: 'proveedor', nombre: 'Pedro', apellido: 'Proveedor', correo: 'proveedor@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3322222222', ciudad: 'Zapopan' },
    { key: 'sinVerificar', nombre: 'Nico', apellido: 'Noverificado', correo: 'noverificado@seed.example.com', rol: 'cliente', emailVerified: false, ciudad: 'Tlaquepaque' }
];

const SERVICES = [
    { titulo: '[Seed] Reparación de fugas', descripcion: 'Detección y reparación de fugas en tubería y llaves.', categoria: 'Plomería', precio: 450, tipoPrecio: 'fijo' },
    { titulo: '[Seed] Instalación eléctrica', descripcion: 'Contactos, apagadores y revisión de tableros.', categoria: 'Electricidad', precio: 300, tipoPrecio: 'por hora' }
] as const;

// seed/assets/ está en la raíz del paquete: sirve igual desde src/scripts (tsx) y dist/scripts (build)
const SEED_PHOTO_PATH = path.join(__dirname, '..', '..', 'seed', 'assets', 'trabajo-ejemplo.png');
const SEED_PHOTO_NAME = '[seed] trabajo-ejemplo.png';

/*
 * Sube seed/assets/trabajo-ejemplo.png como foto del proveedor de prueba usando el mismo
 * flujo que POST /api/suppliers/:id/photos (magic bytes, key uuid, metadatos en "files").
 * Idempotente: si ya hay una foto viva con ese nombre, no sube otra.
 * Sin storage configurado solo avisa (el resto del seed sigue).
 */
const seedSupplierPhoto = async (supplierId: string, ownerId: string): Promise<string | null> => {
    if (!isStorageConfigured()) {
        log.warn('Storage S3/R2 sin configurar: se omite la foto de ejemplo (configúralo y vuelve a correr el seed)');
        return null;
    }

    const existente = await fileModel.findOne({ supplier: supplierId, originalName: SEED_PHOTO_NAME, isDeleted: { $ne: true } });
    if (existente) {
        log.info({ file: String(existente._id) }, 'Foto de ejemplo ya existe');
        return String(existente._id);
    }

    const foto = await createSupplierPhoto({
        supplierId,
        ownerId,
        file: { buffer: await readFile(SEED_PHOTO_PATH), originalname: SEED_PHOTO_NAME }
    });
    log.info({ file: foto._id }, 'Foto de ejemplo subida');
    return foto._id;
};

const run = async () => {
    if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
        throw new Error('Seed bloqueado con NODE_ENV=production (usa SEED_ALLOW_PRODUCTION=true si de verdad quieres)');
    }
    if (!process.env.MONGODB_URI) throw new Error('Falta MONGODB_URI');

    await mongoose.connect(process.env.MONGODB_URI);
    log.info('Conectado a MongoDB');

    const password = await bcrypt.hash(SEED_PASSWORD, 10);
    const ids = new Map<SeedUser['key'], mongoose.Types.ObjectId>();
    const id = (key: SeedUser['key']) => {
        const value = ids.get(key);
        if (!value) throw new Error(`Usuario de seed no creado: ${key}`);
        return value;
    };

    // 1) Usuarios (upsert por correo; se resetean contraseña, rol y verificación)
    for (const u of USERS) {
        const { key, ...data } = u;
        const doc = await usuarioModel.findOneAndUpdate(
            { correo: u.correo },
            { $set: { ...data, password, isDeleted: false } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
        );
        ids.set(key, doc._id);
        log.info({ correo: u.correo, rol: u.rol, emailVerified: u.emailVerified }, `Usuario listo: ${u.correo}`);
    }

    // 2) Perfil de proveedor
    const perfil = await proveedorModel.findOneAndUpdate(
        { usuario: id('proveedor') },
        {
            $set: {
                descripcion: 'Plomero y electricista con 8 años de experiencia (datos de seed).',
                experienciaAnios: 8,
                zonaCobertura: ['Guadalajara', 'Zapopan'],
                disponible: true,
                isDeleted: false
            }
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    if (!perfil) throw new Error('No se pudo crear el perfil de proveedor');
    log.info({ proveedor: String(perfil._id) }, 'Perfil de proveedor listo');

    // 3) Servicios del proveedor (upsert por proveedor + título)
    const servicios = [];
    for (const s of SERVICES) {
        const doc = await servicioModel.findOneAndUpdate(
            { proveedor: perfil._id, titulo: s.titulo },
            { $set: { ...s, activo: true, isDeleted: false } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
        );
        if (!doc) throw new Error(`No se pudo crear el servicio ${s.titulo}`);
        servicios.push(doc);
        log.info({ servicio: String(doc._id), titulo: s.titulo }, 'Servicio listo');
    }

    // 4) Una booking pendiente del cliente verificado (para probar aceptar → correo)
    const primero = servicios[0]!;
    const pendiente = await bookingModel.findOne({
        usuario: id('cliente'), servicio: primero._id, estado: 'pendiente', isDeleted: { $ne: true }
    });
    const booking = pendiente ?? await bookingModel.create({
        usuario: id('cliente'),
        servicio: primero._id,
        descripcion: 'Fuga debajo del fregadero (seed)',
        direccion: 'Av. Siempre Viva 742, Guadalajara',
        fechaProgramada: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        estado: 'pendiente'
    });
    log.info({ booking: String(booking._id), reutilizada: !!pendiente }, 'Booking pendiente lista');

    // 5) Una booking completada con su reseña (para ver calificaciones en el catálogo)
    const segundo = servicios[1]!;
    const completada = await bookingModel.findOne({
        usuario: id('cliente'), servicio: segundo._id, estado: 'completada', isDeleted: { $ne: true }
    }) ?? await bookingModel.create({
        usuario: id('cliente'),
        servicio: segundo._id,
        descripcion: 'Cambiar dos contactos de la cocina (seed)',
        direccion: 'Av. Siempre Viva 742, Guadalajara',
        estado: 'completada'
    });
    const resena = await reviewModel.findOneAndUpdate(
        { booking: completada._id, isDeleted: false },
        {
            $setOnInsert: {
                booking: completada._id,
                usuario: id('cliente'),
                proveedor: perfil._id,
                servicio: segundo._id,
                calificacion: 5,
                comentario: 'Llegó puntual y dejó todo funcionando. ¡Recomendado! (seed)'
            }
        },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    log.info({ booking: String(completada._id), review: String(resena?._id) }, 'Booking completada con reseña lista');

    // 6) Foto de trabajo de ejemplo (solo si el storage S3/R2 está configurado)
    const fotoId = await seedSupplierPhoto(String(perfil._id), String(id('proveedor')));

    log.info({
        credenciales: 'README → Usuarios de prueba',
        proveedor: String(perfil._id),
        servicio: String(primero._id),
        bookingPendiente: String(booking._id),
        bookingCompletada: String(completada._id),
        foto: fotoId ?? 'omitida (storage sin configurar)'
    }, 'Seed completado');
};

run()
    .catch((err) => {
        log.error({ err }, 'Seed falló');
        process.exitCode = 1;
    })
    .finally(async () => {
        await mongoose.disconnect().catch(() => undefined);
        logger.flush();
    });
