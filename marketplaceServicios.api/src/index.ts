import { config } from 'dotenv';
config({ quiet: true });

import { connect, disconnect } from 'mongoose';
import type { Server } from 'http';

import { logger } from './config/logger';
import app from './app';
import { setupPassport } from './config/passport';
import { initRealtime } from './realtime';
import { apiPublicUrl, corsOrigins, cookieSameSite, secureCookies, missingProductionUrls } from './config/runtime';

const log = logger.child({ module: 'server' });

const exitWith = (code: number) => logger.flush(() => process.exit(code));

process.on('unhandledRejection', (reason) => {
    log.error({ err: reason }, 'Promesa rechazada sin manejar');
});

process.on('uncaughtException', (err) => {
    log.fatal({ err }, 'Excepción no capturada; se detiene el proceso');
    exitWith(1);
});

// Variables sin las que la app no puede funcionar: falla rápido en lugar de arrancar a medias
const REQUIRED_ENV = ['JWT_SECRET', 'MONGODB_URI'] as const;
const missing = REQUIRED_ENV.filter((name) => !process.env[name]?.trim());

if (missing.length > 0) {
    log.fatal({ missing }, `Faltan variables de entorno obligatorias: ${missing.join(', ')}`);
    exitWith(1);
} else {
    // Después de config(): lee GOOGLE_* del entorno. Sin ellas solo avisa, no detiene el arranque.
    setupPassport();

    const port = Number(process.env.PORT) || 3000;
    const uri = process.env.MONGODB_URI as string;
    let server: Server | undefined;
    let io: ReturnType<typeof initRealtime> | undefined;

    connect(uri).then(() => {
        log.info('Conectado a MongoDB');

        server = app.listen(port, () => {
            log.info(
                { port, logLevel: logger.level, env: process.env.NODE_ENV ?? 'development', corsOrigins, cookie: { sameSite: cookieSameSite, secure: secureCookies } },
                `App is running on ${apiPublicUrl()}/`
            );
            const faltan = missingProductionUrls();
            if (faltan.length > 0) {
                log.warn({ missing: faltan }, `Producción sin URL pública: los enlaces de correo, Google y Swagger usarán localhost. Define ${faltan.join(', ')}`);
            }
        });

        // Socket.IO comparte el mismo servidor HTTP/puerto que la API
        io = initRealtime(server);

        server.on('error', (err) => {
            log.fatal({ err }, 'Error del servidor HTTP');
            exitWith(1);
        });
    }).catch((err) => {
        log.fatal({ err }, 'Error al conectarse en la base de datos');
        exitWith(1);
    });

    // Apagado ordenado: Docker / la plataforma manda SIGTERM antes de matar el contenedor
    let shuttingDown = false;
    const shutdown = (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        log.info({ signal }, 'Señal recibida; cerrando el servidor');

        // Si algo se cuelga, no esperar para siempre
        setTimeout(() => {
            log.error('El apagado tardó demasiado; se fuerza la salida');
            exitWith(1);
        }, 10_000).unref();

        const closeDb = () => disconnect()
            .then(() => exitWith(0))
            .catch((err) => {
                log.error({ err }, 'Error al cerrar la conexión a MongoDB');
                exitWith(1);
            });

        if (!server) return void closeDb();
        // io.close() desconecta los sockets y cierra también el servidor HTTP
        if (io) io.close(() => void closeDb());
        else server.close(() => void closeDb());
        server.closeIdleConnections();
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
}
