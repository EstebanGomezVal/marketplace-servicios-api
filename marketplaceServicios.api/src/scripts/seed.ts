import { config } from 'dotenv';
config({ quiet: true });

import crypto from 'crypto';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { logger } from '../config/logger';
import usuarioModel from '../models/Usuario.model';
import proveedorModel from '../models/Proveedor.model';
import servicioModel, { CATEGORIAS_VALIDAS, TIPOS_PRECIO_VALIDOS } from '../models/offering.model';
import bookingModel, { type EstadoBooking } from '../models/Booking.model';
import fileModel from '../models/File.model';
import reviewModel from '../models/Review.model';
import { isStorageConfigured } from '../services/storage.service';
import { createSupplierPhoto } from '../services/files.service';
import path from 'path';
import { readFile } from 'fs/promises';

/*
 * Datos de demostración: un marketplace "lleno" en la zona metropolitana de Guadalajara.
 *   npm run seed            (dev, con tsx)
 *   npm run seed:dist       (tras npm run build)
 *
 * Crea:
 *  - Admin: la cuenta real del dueño del proyecto (SEED_ADMIN_EMAIL, por defecto estebangmzv@gmail.com).
 *    Su contraseña NO está en el repo: se toma de SEED_ADMIN_PASSWORD si existe; si no, la cuenta
 *    conserva la que ya tenía o, si es nueva, se crea con una contraseña aleatoria que nadie conoce
 *    (entra con "¿Olvidaste tu contraseña?" o con Google).
 *  - 8 proveedores con perfil, ubicación y servicios coherentes con su oficio.
 *  - 6 clientes verificados y 1 sin verificar.
 *  - Solicitudes en todos los estados y reseñas con fechas repartidas en los últimos meses.
 *
 * - Idempotente: usuarios por correo, perfiles por usuario, servicios por proveedor + título,
 *   solicitudes por cliente + servicio + descripción y reseñas por solicitud.
 * - NO borra datos existentes (la base puede ser compartida).
 * - No envía correos. Las cuentas de demo usan @seed.example.com (dominio reservado, no recibe correo).
 * - Si S3/R2 está configurado, sube seed/assets/trabajo-ejemplo.png como foto de un proveedor.
 * - Se niega a correr con NODE_ENV=production salvo SEED_ALLOW_PRODUCTION=true.
 *
 * Las credenciales están en el README ("Usuarios de prueba"). Mantener ambos en sincronía.
 */

const log = logger.child({ module: 'seed' });

export const SEED_PASSWORD = 'Seed1234!';

const DIA = 24 * 60 * 60 * 1000;
const haceDias = (d: number) => new Date(Date.now() - d * DIA);

type Rol = 'cliente' | 'proveedor';
type Categoria = typeof CATEGORIAS_VALIDAS[number];
type TipoPrecio = typeof TIPOS_PRECIO_VALIDOS[number];

type DemoUser = {
    key: string;
    nombre: string;
    apellido: string;
    correo: string;
    rol: Rol;
    emailVerified: boolean;
    telefono?: string;
    ciudad: string;
};

type DemoService = {
    titulo: string;
    descripcion: string;
    categoria: Categoria;
    precio: number;
    tipoPrecio: TipoPrecio;
    activo?: boolean;
};

type DemoProvider = {
    user: DemoUser;
    descripcion: string;
    experienciaAnios: number;
    zonaCobertura: string[];
    disponible: boolean;
    ubicacion?: { lat: number; lng: number; displayName: string; query: string };
    servicios: DemoService[];
};

/* ---------------------------------------------------------------- Proveedores */

const PROVIDERS: DemoProvider[] = [
    {
        user: { key: 'pedro', nombre: 'Pedro', apellido: 'Hernández Ruiz', correo: 'proveedor@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345601', ciudad: 'Guadalajara' },
        descripcion: 'Plomero certificado con 12 años de experiencia en casas y departamentos. Fugas, calentadores, drenaje y tinacos. Trabajo garantizado por 3 meses.',
        experienciaAnios: 12,
        zonaCobertura: ['Guadalajara', 'Zapopan', 'Tlaquepaque'],
        disponible: true,
        ubicacion: { lat: 20.6767, lng: -103.3475, displayName: 'Centro, Guadalajara, Jalisco, México', query: 'Centro, Guadalajara' },
        servicios: [
            { titulo: 'Reparación de fugas de agua', descripcion: 'Detección y reparación de fugas en tubería, llaves, mezcladoras y WC. Incluye revisión de presión.', categoria: 'Plomería', precio: 450, tipoPrecio: 'fijo' },
            { titulo: 'Instalación de calentador de agua', descripcion: 'Instalación de calentador de depósito o de paso (gas o eléctrico). El calentador lo pone el cliente; incluye conexiones y prueba.', categoria: 'Plomería', precio: 850, tipoPrecio: 'fijo' },
            { titulo: 'Destape de drenaje y coladeras', descripcion: 'Destape con guía mecánica de coladeras, lavabos, fregaderos y drenaje principal.', categoria: 'Plomería', precio: 600, tipoPrecio: 'fijo' },
            { titulo: 'Instalación de tinaco y bomba', descripcion: 'Subida e instalación de tinaco de hasta 1,100 L, bomba presurizadora y flotador. Precio final según altura y material.', categoria: 'Plomería', precio: 1500, tipoPrecio: 'cotización' }
        ]
    },
    {
        user: { key: 'jorge', nombre: 'Jorge', apellido: 'Ramírez Ochoa', correo: 'jorge.electricista@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345602', ciudad: 'Zapopan' },
        descripcion: 'Electricista residencial con 9 años de experiencia. Instalaciones nuevas, centros de carga, iluminación y detección de cortos. Material con factura.',
        experienciaAnios: 9,
        zonaCobertura: ['Zapopan', 'Guadalajara'],
        disponible: true,
        ubicacion: { lat: 20.7214, lng: -103.3918, displayName: 'Zapopan, Jalisco, México', query: 'Zapopan centro' },
        servicios: [
            { titulo: 'Instalación de contactos y apagadores', descripcion: 'Instalación o cambio de contactos, apagadores y salidas nuevas. Se cobra por hora de trabajo más material.', categoria: 'Electricidad', precio: 250, tipoPrecio: 'por hora' },
            { titulo: 'Revisión y cambio de centro de carga', descripcion: 'Diagnóstico de pastillas que se botan, cambio de centro de carga y balanceo de circuitos.', categoria: 'Electricidad', precio: 1200, tipoPrecio: 'fijo' },
            { titulo: 'Instalación de lámparas y ventiladores de techo', descripcion: 'Instalación de ventilador de techo o lámpara colgante, con soporte reforzado si hace falta.', categoria: 'Electricidad', precio: 350, tipoPrecio: 'fijo' },
            { titulo: 'Cableado eléctrico para casa nueva', descripcion: 'Proyecto de instalación eléctrica completa para obra nueva o remodelación. Cotización con visita.', categoria: 'Electricidad', precio: 8000, tipoPrecio: 'cotización' }
        ]
    },
    {
        user: { key: 'laura', nombre: 'Laura', apellido: 'Gómez Fuentes', correo: 'laura.carpinteria@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345603', ciudad: 'Tlaquepaque' },
        descripcion: 'Taller de carpintería familiar con 15 años haciendo muebles a la medida en MDF, melamina y madera de pino. Diseño en 3D antes de fabricar.',
        experienciaAnios: 15,
        zonaCobertura: ['Tlaquepaque', 'Guadalajara', 'Tonalá'],
        disponible: true,
        ubicacion: { lat: 20.6409, lng: -103.3117, displayName: 'San Pedro Tlaquepaque, Jalisco, México', query: 'Tlaquepaque centro' },
        servicios: [
            { titulo: 'Closets a la medida', descripcion: 'Diseño, fabricación e instalación de closets en melamina con cajones, entrepaños y tubo. Precio de referencia para 2.5 m.', categoria: 'Carpintería', precio: 9500, tipoPrecio: 'cotización' },
            { titulo: 'Reparación de puertas y chapas', descripcion: 'Ajuste de puertas que rozan o no cierran, cambio de bisagras y chapas.', categoria: 'Carpintería', precio: 400, tipoPrecio: 'fijo' },
            { titulo: 'Muebles de cocina integral', descripcion: 'Cocina integral a la medida con cubierta, alacenas y herrajes de cierre suave. Precio de referencia para cocina lineal de 3 m.', categoria: 'Carpintería', precio: 18000, tipoPrecio: 'cotización' }
        ]
    },
    {
        user: { key: 'mariana', nombre: 'Mariana', apellido: 'Torres Vega', correo: 'mariana.limpieza@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345604', ciudad: 'Zapopan' },
        descripcion: 'Equipo de limpieza profesional con 6 años de experiencia. Llevamos productos y equipo. Personal de confianza con referencias.',
        experienciaAnios: 6,
        zonaCobertura: ['Zapopan', 'Guadalajara', 'Tlajomulco'],
        disponible: true,
        ubicacion: { lat: 20.6829, lng: -103.4447, displayName: 'Ciudad Granja, Zapopan, Jalisco, México', query: 'Ciudad Granja, Zapopan' },
        servicios: [
            { titulo: 'Limpieza profunda de casa', descripcion: 'Limpieza a fondo de cocina, baños, pisos, ventanas y muebles. Mínimo 4 horas.', categoria: 'Limpieza', precio: 180, tipoPrecio: 'por hora' },
            { titulo: 'Lavado de salas y colchones', descripcion: 'Lavado con máquina de inyección y extracción. Precio por sala de 3 piezas o 2 colchones matrimoniales.', categoria: 'Limpieza', precio: 650, tipoPrecio: 'fijo' },
            { titulo: 'Limpieza después de obra', descripcion: 'Retiro de polvo, restos de pintura y cemento después de una remodelación. Casa de hasta 120 m².', categoria: 'Limpieza', precio: 2500, tipoPrecio: 'fijo' }
        ]
    },
    {
        user: { key: 'raul', nombre: 'Raúl', apellido: 'Castillo Mendoza', correo: 'raul.jardineria@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345605', ciudad: 'Tlajomulco' },
        descripcion: 'Jardinero con 10 años de experiencia. Mantenimiento mensual, poda de árboles con equipo de altura y diseño de jardines.',
        experienciaAnios: 10,
        zonaCobertura: ['Tlajomulco', 'Zapopan', 'Guadalajara'],
        disponible: true,
        ubicacion: { lat: 20.4736, lng: -103.4469, displayName: 'Tlajomulco de Zúñiga, Jalisco, México', query: 'Tlajomulco' },
        servicios: [
            { titulo: 'Mantenimiento de jardín', descripcion: 'Corte de pasto, orillado, poda de arbustos y retiro de basura vegetal. Jardín de hasta 100 m².', categoria: 'Jardinería', precio: 500, tipoPrecio: 'fijo' },
            { titulo: 'Poda de árboles', descripcion: 'Poda de formación o de altura (hasta 12 m) con retiro de ramas. Precio según tamaño del árbol.', categoria: 'Jardinería', precio: 1200, tipoPrecio: 'cotización' },
            { titulo: 'Instalación de pasto en rollo', descripcion: 'Preparación de terreno, tierra negra e instalación de pasto San Agustín. Precio de referencia para 30 m².', categoria: 'Jardinería', precio: 3500, tipoPrecio: 'cotización' },
            // Inactivo: el proveedor lo pausó (se ve en su panel y en /admin, no en el catálogo)
            { titulo: 'Sistema de riego automático', descripcion: 'Diseño e instalación de riego por aspersión con programador. Pausado fuera de temporada.', categoria: 'Jardinería', precio: 4000, tipoPrecio: 'cotización', activo: false }
        ]
    },
    {
        user: { key: 'arturo', nombre: 'Arturo', apellido: 'Navarro Silva', correo: 'arturo.construccion@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345606', ciudad: 'Tonalá' },
        descripcion: 'Maestro de obra con 20 años de experiencia y cuadrilla propia. Impermeabilización, pintura, pisos y remodelaciones completas.',
        experienciaAnios: 20,
        zonaCobertura: ['Tonalá', 'Tlaquepaque', 'Guadalajara', 'Zapopan'],
        disponible: true,
        ubicacion: { lat: 20.6245, lng: -103.2343, displayName: 'Tonalá, Jalisco, México', query: 'Tonalá centro' },
        servicios: [
            { titulo: 'Impermeabilización de azoteas', descripcion: 'Limpieza, sellado de grietas y aplicación de impermeabilizante acrílico de 5 años. Precio de referencia para 50 m².', categoria: 'Construcción', precio: 4500, tipoPrecio: 'cotización' },
            { titulo: 'Pintura de interiores', descripcion: 'Resanado y pintura vinílica en muros y plafones. Precio de referencia para sala-comedor y 2 recámaras.', categoria: 'Construcción', precio: 3000, tipoPrecio: 'cotización' },
            { titulo: 'Colocación de piso y azulejo', descripcion: 'Colocación de piso cerámico, porcelanato o azulejo en muros. El material lo pone el cliente.', categoria: 'Construcción', precio: 5000, tipoPrecio: 'cotización' },
            { titulo: 'Remodelación de baño', descripcion: 'Remodelación completa: demolición, plomería, azulejo, cancel y muebles de baño.', categoria: 'Construcción', precio: 25000, tipoPrecio: 'cotización' }
        ]
    },
    {
        user: { key: 'daniela', nombre: 'Daniela', apellido: 'Ruiz Paredes', correo: 'daniela.tecnologia@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345607', ciudad: 'Guadalajara' },
        descripcion: 'Ingeniera en sistemas con 7 años dando soporte a hogares y pequeños negocios: redes WiFi, cámaras, computadoras e impresoras.',
        experienciaAnios: 7,
        zonaCobertura: ['Guadalajara', 'Zapopan'],
        disponible: true,
        ubicacion: { lat: 20.6935, lng: -103.387, displayName: 'Providencia, Guadalajara, Jalisco, México', query: 'Providencia, Guadalajara' },
        servicios: [
            { titulo: 'Instalación de red WiFi y repetidores', descripcion: 'Diagnóstico de cobertura e instalación de sistema mesh o repetidores para que haya señal en toda la casa.', categoria: 'Tecnología', precio: 700, tipoPrecio: 'fijo' },
            { titulo: 'Formateo y mantenimiento de computadora', descripcion: 'Respaldo de información, formateo, instalación de programas y limpieza interna de laptop o PC.', categoria: 'Tecnología', precio: 450, tipoPrecio: 'fijo' },
            { titulo: 'Instalación de cámaras de seguridad', descripcion: 'Kit de 4 cámaras con grabador y acceso desde el celular. Precio de referencia con cableado hasta 20 m.', categoria: 'Tecnología', precio: 3800, tipoPrecio: 'cotización' },
            { titulo: 'Soporte técnico a domicilio', descripcion: 'Configuración de impresoras, correo, televisión inteligente y solución de problemas en general.', categoria: 'Tecnología', precio: 300, tipoPrecio: 'por hora' }
        ]
    },
    {
        // Sin ubicación y NO disponible: muestra el badge "No disponible" en el catálogo
        user: { key: 'fernando', nombre: 'Fernando', apellido: 'Morales Lara', correo: 'fernando.reparaciones@seed.example.com', rol: 'proveedor', emailVerified: true, telefono: '3312345608', ciudad: 'Zapopan' },
        descripcion: 'Técnico en línea blanca y cerrajero con 11 años de experiencia. De vacaciones hasta fin de mes: no estoy tomando trabajos por ahora.',
        experienciaAnios: 11,
        zonaCobertura: ['Zapopan', 'Guadalajara'],
        disponible: false,
        servicios: [
            { titulo: 'Reparación de lavadoras y refrigeradores', descripcion: 'Diagnóstico y reparación de lavadoras, secadoras y refrigeradores de todas las marcas. La revisión se descuenta del arreglo.', categoria: 'Otro', precio: 500, tipoPrecio: 'fijo' },
            { titulo: 'Cerrajería: apertura y cambio de chapas', descripcion: 'Apertura de puertas sin dañar, cambio de cilindro y duplicado de llaves en sitio.', categoria: 'Otro', precio: 450, tipoPrecio: 'fijo' }
        ]
    }
];

/* ---------------------------------------------------------------- Clientes */

const CLIENTS: DemoUser[] = [
    { key: 'carla', nombre: 'Carla', apellido: 'Ramírez López', correo: 'cliente@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111111', ciudad: 'Guadalajara' },
    { key: 'sofia', nombre: 'Sofía', apellido: 'Martínez Aguilar', correo: 'sofia.martinez@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111112', ciudad: 'Guadalajara' },
    { key: 'diego', nombre: 'Diego', apellido: 'López Cervantes', correo: 'diego.lopez@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111113', ciudad: 'Guadalajara' },
    { key: 'ana', nombre: 'Ana', apellido: 'García Medina', correo: 'ana.garcia@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111114', ciudad: 'Zapopan' },
    { key: 'luis', nombre: 'Luis', apellido: 'Hernández Ríos', correo: 'luis.hernandez@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111115', ciudad: 'Tlaquepaque' },
    { key: 'valeria', nombre: 'Valeria', apellido: 'Castro Núñez', correo: 'valeria.castro@seed.example.com', rol: 'cliente', emailVerified: true, telefono: '3311111116', ciudad: 'Zapopan' },
    { key: 'nicolas', nombre: 'Nicolás', apellido: 'Pérez Ibarra', correo: 'noverificado@seed.example.com', rol: 'cliente', emailVerified: false, ciudad: 'Tlaquepaque' }
];

/* ---------------------------------------------------------------- Solicitudes y reseñas */

type DemoBooking = {
    cliente: string;
    servicio: string;          // título del servicio
    estado: EstadoBooking;
    creadaHaceDias: number;
    programadaEnDias: number;  // negativo = en el pasado
    descripcion: string;
    direccion: string;
    resena?: { calificacion: number; comentario: string };
};

const BOOKINGS: DemoBooking[] = [
    // Completadas con reseña
    { cliente: 'sofia', servicio: 'Reparación de fugas de agua', estado: 'completada', creadaHaceDias: 60, programadaEnDias: -57, descripcion: 'Fuga en la llave del lavabo del baño principal', direccion: 'Av. Chapultepec 480, Col. Americana, Guadalajara', resena: { calificacion: 5, comentario: 'Pedro llegó a la hora acordada, encontró la fuga rápido y dejó todo limpio. Muy recomendable.' } },
    { cliente: 'diego', servicio: 'Instalación de calentador de agua', estado: 'completada', creadaHaceDias: 45, programadaEnDias: -41, descripcion: 'Cambiar calentador de depósito de 40 L por uno de paso', direccion: 'Calle Pino Suárez 1220, Col. Santa Teresita, Guadalajara', resena: { calificacion: 4, comentario: 'Buen trabajo y precio justo. Tardó un poco más porque faltaba una conexión, pero quedó funcionando perfecto.' } },
    { cliente: 'ana', servicio: 'Destape de drenaje y coladeras', estado: 'completada', creadaHaceDias: 30, programadaEnDias: -28, descripcion: 'La coladera del patio se regresa cuando llueve', direccion: 'Av. Guadalupe 3150, Col. Chapalita, Zapopan', resena: { calificacion: 5, comentario: 'Lo resolvió en menos de una hora y me explicó cómo evitar que se vuelva a tapar.' } },
    { cliente: 'carla', servicio: 'Instalación de contactos y apagadores', estado: 'completada', creadaHaceDias: 50, programadaEnDias: -46, descripcion: 'Agregar 3 contactos en la recámara y cambiar 2 apagadores', direccion: 'Av. Hidalgo 1500, Col. Ladrón de Guevara, Guadalajara', resena: { calificacion: 5, comentario: 'Jorge explicó todo antes de empezar y dejó la instalación muy ordenada. Volvería a contratarlo.' } },
    { cliente: 'luis', servicio: 'Revisión y cambio de centro de carga', estado: 'completada', creadaHaceDias: 40, programadaEnDias: -35, descripcion: 'Se bota la pastilla cuando uso el microondas y la plancha', direccion: 'Calle Independencia 210, Centro, Tlaquepaque', resena: { calificacion: 5, comentario: 'Encontró un corto en la cocina y cambió el centro de carga. Desde entonces no ha vuelto a fallar.' } },
    { cliente: 'valeria', servicio: 'Instalación de lámparas y ventiladores de techo', estado: 'completada', creadaHaceDias: 25, programadaEnDias: -22, descripcion: 'Instalar 2 ventiladores de techo en recámaras', direccion: 'Av. Patria 1891, Col. Jardines Universidad, Zapopan', resena: { calificacion: 4, comentario: 'Quedaron bien instalados y sin ruido. Tuvo que regresar al día siguiente por una pieza, pero cumplió.' } },
    { cliente: 'sofia', servicio: 'Closets a la medida', estado: 'completada', creadaHaceDias: 90, programadaEnDias: -70, descripcion: 'Closet de 2.5 m para la recámara principal, con cajonera', direccion: 'Av. Chapultepec 480, Col. Americana, Guadalajara', resena: { calificacion: 5, comentario: 'Excelente acabado. El closet quedó idéntico al diseño en 3D que me mostró. Vale cada peso.' } },
    { cliente: 'diego', servicio: 'Reparación de puertas y chapas', estado: 'completada', creadaHaceDias: 20, programadaEnDias: -18, descripcion: 'La puerta de entrada roza con el piso y no cierra bien', direccion: 'Calle Pino Suárez 1220, Col. Santa Teresita, Guadalajara', resena: { calificacion: 4, comentario: 'Rápida y amable. Ajustó las bisagras y cambió la chapa en una hora.' } },
    { cliente: 'ana', servicio: 'Limpieza profunda de casa', estado: 'completada', creadaHaceDias: 35, programadaEnDias: -33, descripcion: 'Limpieza general de casa de 2 pisos antes de una reunión familiar', direccion: 'Av. Guadalupe 3150, Col. Chapalita, Zapopan', resena: { calificacion: 5, comentario: 'Dejaron la casa impecable, hasta las ventanas y el horno. Muy puntuales.' } },
    { cliente: 'luis', servicio: 'Lavado de salas y colchones', estado: 'completada', creadaHaceDias: 15, programadaEnDias: -13, descripcion: 'Sala de 3 piezas y 2 colchones matrimoniales', direccion: 'Calle Independencia 210, Centro, Tlaquepaque', resena: { calificacion: 3, comentario: 'La sala quedó bien, pero una mancha del colchón no salió. Fueron puntuales y amables.' } },
    { cliente: 'valeria', servicio: 'Mantenimiento de jardín', estado: 'completada', creadaHaceDias: 28, programadaEnDias: -26, descripcion: 'Corte de pasto, orillado y poda de arbustos del frente', direccion: 'Av. Patria 1891, Col. Jardines Universidad, Zapopan', resena: { calificacion: 5, comentario: 'Raúl deja el jardín precioso. Ya quedamos en que venga cada mes.' } },
    { cliente: 'carla', servicio: 'Poda de árboles', estado: 'completada', creadaHaceDias: 55, programadaEnDias: -50, descripcion: 'Poda de un fresno grande que ya toca los cables de luz', direccion: 'Av. Hidalgo 1500, Col. Ladrón de Guevara, Guadalajara', resena: { calificacion: 4, comentario: 'Trabajo cuidadoso y seguro. Se llevaron todas las ramas.' } },
    { cliente: 'sofia', servicio: 'Impermeabilización de azoteas', estado: 'completada', creadaHaceDias: 75, programadaEnDias: -65, descripcion: 'Azotea de 60 m² con goteras en la recámara', direccion: 'Av. Chapultepec 480, Col. Americana, Guadalajara', resena: { calificacion: 5, comentario: 'Pasó toda la temporada de lluvias y ni una gotera. Muy recomendable.' } },
    { cliente: 'diego', servicio: 'Pintura de interiores', estado: 'completada', creadaHaceDias: 33, programadaEnDias: -25, descripcion: 'Pintar sala, comedor y 2 recámaras de color blanco ostión', direccion: 'Calle Pino Suárez 1220, Col. Santa Teresita, Guadalajara', resena: { calificacion: 2, comentario: 'El color quedó bien, pero tardaron dos días más de lo acordado y mancharon parte del piso.' } },
    { cliente: 'ana', servicio: 'Instalación de red WiFi y repetidores', estado: 'completada', creadaHaceDias: 22, programadaEnDias: -20, descripcion: 'El WiFi no llega a la planta alta ni al patio', direccion: 'Av. Guadalupe 3150, Col. Chapalita, Zapopan', resena: { calificacion: 5, comentario: 'Daniela instaló un sistema mesh y ahora hay buena señal en toda la casa. Muy clara al explicar.' } },
    { cliente: 'luis', servicio: 'Formateo y mantenimiento de computadora', estado: 'completada', creadaHaceDias: 12, programadaEnDias: -11, descripcion: 'Laptop muy lenta, tarda 5 minutos en prender', direccion: 'Calle Independencia 210, Centro, Tlaquepaque', resena: { calificacion: 4, comentario: 'Quedó como nueva. Respaldó todas mis fotos antes de formatear.' } },
    { cliente: 'ana', servicio: 'Instalación de cámaras de seguridad', estado: 'completada', creadaHaceDias: 48, programadaEnDias: -42, descripcion: '4 cámaras exteriores con acceso desde el celular', direccion: 'Av. Guadalupe 3150, Col. Chapalita, Zapopan', resena: { calificacion: 5, comentario: 'Instalación muy limpia, los cables quedaron ocultos y me configuró la app en el celular.' } },
    { cliente: 'valeria', servicio: 'Reparación de lavadoras y refrigeradores', estado: 'completada', creadaHaceDias: 65, programadaEnDias: -60, descripcion: 'La lavadora no centrifuga y hace mucho ruido', direccion: 'Av. Patria 1891, Col. Jardines Universidad, Zapopan', resena: { calificacion: 4, comentario: 'Cambió la banda y el amortiguador. Funciona bien y el precio fue razonable.' } },

    // Completada SIN reseña: para que cliente@seed.example.com pruebe calificar
    { cliente: 'carla', servicio: 'Soporte técnico a domicilio', estado: 'completada', creadaHaceDias: 8, programadaEnDias: -6, descripcion: 'Configurar impresora y correo en 2 computadoras', direccion: 'Av. Hidalgo 1500, Col. Ladrón de Guevara, Guadalajara' },

    // Pendientes (el proveedor puede aceptar o rechazar)
    { cliente: 'carla', servicio: 'Reparación de fugas de agua', estado: 'pendiente', creadaHaceDias: 1, programadaEnDias: 3, descripcion: 'Fuga debajo del fregadero de la cocina', direccion: 'Av. Hidalgo 1500, Col. Ladrón de Guevara, Guadalajara' },
    { cliente: 'sofia', servicio: 'Colocación de piso y azulejo', estado: 'pendiente', creadaHaceDias: 2, programadaEnDias: 10, descripcion: 'Cotizar porcelanato para cocina de 12 m²', direccion: 'Av. Chapultepec 480, Col. Americana, Guadalajara' },
    { cliente: 'luis', servicio: 'Muebles de cocina integral', estado: 'pendiente', creadaHaceDias: 0, programadaEnDias: 14, descripcion: 'Cocina integral en L de 3.2 m por 2 m', direccion: 'Calle Independencia 210, Centro, Tlaquepaque' },
    { cliente: 'valeria', servicio: 'Instalación de red WiFi y repetidores', estado: 'pendiente', creadaHaceDias: 1, programadaEnDias: 4, descripcion: 'Mejorar la señal en la oficina de la casa', direccion: 'Av. Patria 1891, Col. Jardines Universidad, Zapopan' },

    // Aceptadas (el proveedor puede marcarlas como completadas)
    { cliente: 'diego', servicio: 'Mantenimiento de jardín', estado: 'aceptada', creadaHaceDias: 3, programadaEnDias: 2, descripcion: 'Mantenimiento del jardín trasero de 60 m²', direccion: 'Calle Pino Suárez 1220, Col. Santa Teresita, Guadalajara' },
    { cliente: 'ana', servicio: 'Pintura de interiores', estado: 'aceptada', creadaHaceDias: 4, programadaEnDias: 5, descripcion: 'Pintar el estudio y el pasillo', direccion: 'Av. Guadalupe 3150, Col. Chapalita, Zapopan' },
    { cliente: 'carla', servicio: 'Limpieza profunda de casa', estado: 'aceptada', creadaHaceDias: 2, programadaEnDias: 3, descripcion: 'Limpieza a fondo de departamento de 2 recámaras', direccion: 'Av. Hidalgo 1500, Col. Ladrón de Guevara, Guadalajara' },

    // Rechazadas y canceladas
    { cliente: 'luis', servicio: 'Remodelación de baño', estado: 'rechazada', creadaHaceDias: 18, programadaEnDias: -5, descripcion: 'Remodelar baño completo con regadera en lugar de tina', direccion: 'Calle Independencia 210, Centro, Tlaquepaque' },
    { cliente: 'valeria', servicio: 'Closets a la medida', estado: 'rechazada', creadaHaceDias: 10, programadaEnDias: -2, descripcion: 'Closet para cuarto de visitas, lo necesito esta semana', direccion: 'Av. Patria 1891, Col. Jardines Universidad, Zapopan' },
    { cliente: 'sofia', servicio: 'Instalación de contactos y apagadores', estado: 'cancelada', creadaHaceDias: 14, programadaEnDias: -10, descripcion: 'Contacto para el refrigerador (al final ya no fue necesario)', direccion: 'Av. Chapultepec 480, Col. Americana, Guadalajara' },
    { cliente: 'diego', servicio: 'Cerrajería: apertura y cambio de chapas', estado: 'cancelada', creadaHaceDias: 7, programadaEnDias: -6, descripcion: 'Cambiar el cilindro de la puerta principal', direccion: 'Calle Pino Suárez 1220, Col. Santa Teresita, Guadalajara' }
];

/* ---------------------------------------------------------------- Foto de ejemplo */

// seed/assets/ está en la raíz del paquete: sirve igual desde src/scripts (tsx) y dist/scripts (build)
const SEED_PHOTO_PATH = path.join(__dirname, '..', '..', 'seed', 'assets', 'trabajo-ejemplo.png');
const SEED_PHOTO_NAME = '[seed] trabajo-ejemplo.png';

/*
 * Sube seed/assets/trabajo-ejemplo.png como foto del proveedor usando el mismo flujo que
 * POST /api/suppliers/:id/photos (magic bytes, key uuid, metadatos en "files").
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

/* ---------------------------------------------------------------- Admin */

/*
 * El admin es la cuenta real del dueño del proyecto. Nunca se guarda su contraseña en el repo:
 *  - SEED_ADMIN_PASSWORD (opcional, mínimo 8 caracteres) fija la contraseña.
 *  - Sin esa variable: si la cuenta ya existe conserva su contraseña; si es nueva se crea con una
 *    aleatoria que nadie conoce (entrar con "¿Olvidaste tu contraseña?" o con Google).
 */
const seedAdmin = async () => {
    const correo = (process.env.SEED_ADMIN_EMAIL?.trim() || 'estebangmzv@gmail.com').toLowerCase();
    const passwordEnv = process.env.SEED_ADMIN_PASSWORD;
    if (passwordEnv !== undefined && passwordEnv.length < 8) {
        throw new Error('SEED_ADMIN_PASSWORD debe tener al menos 8 caracteres');
    }

    const existente = await usuarioModel.findOne({ correo }).select('_id');
    const set: Record<string, unknown> = { rol: 'admin', emailVerified: true, isDeleted: false };
    const setOnInsert: Record<string, unknown> = { nombre: 'Esteban', apellido: 'Gómez', ciudad: 'Guadalajara' };

    let origen: string;
    if (passwordEnv) {
        set.password = await bcrypt.hash(passwordEnv, 10);
        origen = 'SEED_ADMIN_PASSWORD';
    } else if (existente) {
        origen = 'sin cambios (conserva la que tenía)';
    } else {
        setOnInsert.password = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
        origen = 'aleatoria: usa "¿Olvidaste tu contraseña?" o Google para entrar';
    }

    const admin = await usuarioModel.findOneAndUpdate(
        { correo },
        { $set: set, $setOnInsert: setOnInsert },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
    log.info({ correo, contraseña: origen }, 'Admin listo');
    return admin;
};

/* ---------------------------------------------------------------- Run */

const run = async () => {
    if (process.env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
        throw new Error('Seed bloqueado con NODE_ENV=production (usa SEED_ALLOW_PRODUCTION=true si de verdad quieres)');
    }
    if (!process.env.MONGODB_URI) throw new Error('Falta MONGODB_URI');

    await mongoose.connect(process.env.MONGODB_URI);
    log.info('Conectado a MongoDB');

    // 1) Admin (cuenta real)
    await seedAdmin();

    // 2) Usuarios de demo (upsert por correo; se resetean contraseña, rol y verificación)
    const password = await bcrypt.hash(SEED_PASSWORD, 10);
    const userIds = new Map<string, mongoose.Types.ObjectId>();
    for (const u of [...PROVIDERS.map((p) => p.user), ...CLIENTS]) {
        const { key, ...data } = u;
        const doc = await usuarioModel.findOneAndUpdate(
            { correo: u.correo },
            { $set: { ...data, password, isDeleted: false } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
        );
        userIds.set(key, doc._id);
    }
    log.info({ proveedores: PROVIDERS.length, clientes: CLIENTS.length }, 'Usuarios de demo listos');

    const userId = (key: string) => {
        const value = userIds.get(key);
        if (!value) throw new Error(`Usuario de seed no creado: ${key}`);
        return value;
    };

    // 3) Perfiles de proveedor y sus servicios
    const servicios = new Map<string, { _id: mongoose.Types.ObjectId; proveedor: mongoose.Types.ObjectId }>();
    let pedroPerfil: string | null = null;
    for (const p of PROVIDERS) {
        const set: Record<string, unknown> = {
            descripcion: p.descripcion,
            experienciaAnios: p.experienciaAnios,
            zonaCobertura: p.zonaCobertura,
            disponible: p.disponible,
            isDeleted: false
        };
        if (p.ubicacion) set.ubicacion = { ...p.ubicacion, geocodedAt: haceDias(30) };

        const perfil = await proveedorModel.findOneAndUpdate(
            { usuario: userId(p.user.key) },
            p.ubicacion ? { $set: set } : { $set: set, $unset: { ubicacion: 1 } },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
        );
        if (!perfil) throw new Error(`No se pudo crear el perfil de ${p.user.correo}`);
        if (p.user.key === 'pedro') pedroPerfil = String(perfil._id);

        for (const s of p.servicios) {
            const doc = await servicioModel.findOneAndUpdate(
                { proveedor: perfil._id, titulo: s.titulo },
                { $set: { ...s, activo: s.activo ?? true, isDeleted: false } },
                { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
            );
            if (!doc) throw new Error(`No se pudo crear el servicio ${s.titulo}`);
            servicios.set(s.titulo, { _id: doc._id, proveedor: perfil._id });
        }
    }
    log.info({ perfiles: PROVIDERS.length, servicios: servicios.size }, 'Proveedores y servicios listos');

    // 4) Solicitudes con fechas repartidas y sus reseñas
    let creadas = 0;
    let resenas = 0;
    for (const b of BOOKINGS) {
        const servicio = servicios.get(b.servicio);
        if (!servicio) throw new Error(`Servicio inexistente en BOOKINGS: ${b.servicio}`);
        const usuario = userId(b.cliente);

        const creada = haceDias(b.creadaHaceDias);
        const programada = new Date(Date.now() + b.programadaEnDias * DIA);
        const actualizada = b.estado === 'completada'
            ? new Date(Math.min(programada.getTime() + DIA / 4, Date.now()))
            : b.estado === 'pendiente'
                ? creada
                : new Date(Math.min(creada.getTime() + DIA / 2, Date.now()));

        let booking = await bookingModel.findOne({
            usuario, servicio: servicio._id, descripcion: b.descripcion, isDeleted: { $ne: true }
        });
        if (!booking) {
            booking = new bookingModel({
                usuario,
                servicio: servicio._id,
                descripcion: b.descripcion,
                direccion: b.direccion,
                fechaProgramada: programada,
                estado: b.estado,
                createdAt: creada,
                updatedAt: actualizada
            });
            await booking.save({ timestamps: false });
            creadas++;
        }

        if (b.resena && booking.estado === 'completada') {
            const fecha = new Date(Math.min(actualizada.getTime() + DIA, Date.now()));
            await reviewModel.findOneAndUpdate(
                { booking: booking._id, isDeleted: false },
                {
                    $setOnInsert: {
                        booking: booking._id,
                        usuario,
                        proveedor: servicio.proveedor,
                        servicio: servicio._id,
                        calificacion: b.resena.calificacion,
                        comentario: b.resena.comentario,
                        createdAt: fecha,
                        updatedAt: fecha
                    }
                },
                { upsert: true, setDefaultsOnInsert: true, timestamps: false }
            );
            resenas++;
        }
    }
    log.info({ solicitudes: BOOKINGS.length, nuevas: creadas, resenas }, 'Solicitudes y reseñas listas');

    // 5) Foto de trabajo de ejemplo (solo si el storage S3/R2 está configurado)
    const fotoId = pedroPerfil ? await seedSupplierPhoto(pedroPerfil, String(userId('pedro'))) : null;

    log.info({
        credenciales: 'README → Usuarios de prueba',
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
