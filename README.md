# marketplace-servicios-api

Marketplace de servicios (plomería, electricidad, etc.) con API REST y vistas HTML.

## Tecnologías
- Node.js, Express 5, TypeScript
- MongoDB Atlas + Mongoose
- Handlebars (vistas), Zod (validación)
- JWT (cookie `token` y `Authorization: Bearer`), Passport (Google OAuth)
- Nodemailer (correos), pino (logs), swagger-jsdoc + swagger-ui-express (`/docs`)
- AWS SDK v3 (`@aws-sdk/client-s3`) para Amazon S3 / Cloudflare R2, multer (subidas en memoria)
- Socket.IO (eventos en tiempo real), Nominatim / OpenStreetMap (geocodificación, `fetch` nativo)

## Requisitos
- Node.js 24.22.0
- Cuenta MongoDB Atlas (lo único obligatorio). 
- Opcionales: Google OAuth, SMTP, un bucket S3/R2 (fotos) y salida a internet hacia Nominatim (geocode).
- Docker (opcional, para la imagen de producción).

## Instalación
```bash
git clone https://github.com/EstebanGomezVal/marketplace-servicios-api
cd marketplace-servicios-api/marketplaceServicios.api
npm install
cp .env.example .env
```

## Cómo ejecutarlo

| Comando | Qué hace |
|---|---|
| `npm run dev` | Desarrollo con recarga (`tsx watch`) |
| `npm run build` | Compila a `dist/` |
| `npm run typecheck` | Revisa tipos sin generar archivos (lo corre el CI) |
| `npm start` | Ejecuta la versión compilada (`dist/index.js`) |
| `npm run seed` | Crea o actualiza los datos de prueba (ver *Usuarios de prueba*) |
| `npm run seed:dist` | Igual, pero desde `dist/` (tras `npm run build`) |
| `npm run socket:demo` | Demo de Socket.IO sin frontend (ver *Probar sockets sin frontend*). Requiere el servidor arriba y el seed |

Con el servidor arriba (`PORT=3000` por defecto):
- Interfaz web: `http://localhost:3000/servicios` (ver *Interfaz web: qué puede hacer cada rol*)
- API: `http://localhost:3000/api/...`
- Documentación: `http://localhost:3000/docs`
- Socket.IO: `http://localhost:3000` (mismo puerto)
- Health checks: `http://localhost:3000/health` (proceso vivo) y `/health/ready` (listo: MongoDB conectado)

## Variables de entorno

La plantilla completa y comentada está en `marketplaceServicios.api/.env.example` (sin secretos).

| Variable | Obligatoria | Por defecto | Uso |
|---|---|---|---|
| `MONGODB_URI` | **Sí** | — | Cadena de conexión de Atlas |
| `JWT_SECRET` | **Sí** | — | Firma de los JWT. Sin ella el servidor no arranca |
| `PORT` | No | `3000` | Puerto HTTP |
| `NODE_ENV` | No | — | `production` → logs JSON, sin Ethereal y seed bloqueado |
| `APP_URL` | En producción | `API_PUBLIC_URL` → `http://localhost:<PORT>` | URL pública de las vistas Handlebars; base de los correos si no hay `FRONTEND_URL` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | No | — | Si falta alguna, Google queda desactivado (warn en el log) |
| `GOOGLE_CALLBACK_URL` | No | `<API_PUBLIC_URL>/api/auth/google/callback` | Debe coincidir con la consola de Google |
| `SMTP_HOST` | No | — | Vacío → Ethereal en desarrollo; en producción no se envía nada |
| `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | No | `587` | Credenciales SMTP (Mailtrap, etc.) |
| `SMTP_SECURE` | No | según el puerto | `true` para 465 |
| `MAIL_FROM` | No | `Marketplace Servicios <no-reply@marketplace.local>` | Remitente |
| `MAIL_DISABLED` | No | `false` | `true` → no envía correos (solo warn) |
| `VERIFY_EMAIL_TTL_HOURS` | No | `24` | Vigencia del enlace de verificación |
| `RESET_PASSWORD_TTL_MINUTES` | No | `30` | Vigencia del enlace para restablecer la contraseña |
| `LOG_LEVEL` | No | `info` | `trace` … `fatal`, `silent` |
| `SEED_ALLOW_PRODUCTION` | No | — | `true` permite `npm run seed` con `NODE_ENV=production` |
| `SEED_ADMIN_EMAIL` | No | `estebangmzv@gmail.com` | Cuenta que el seed deja como admin |
| `SEED_ADMIN_PASSWORD` | No | — | Fija la contraseña de ese admin (mín. 8). Sin ella conserva la que ya tenía |
| **Nuevas (entrega 4)** | | | |
| `AWS_REGION` | Para fotos | — (con R2: `auto`) | Región del bucket |
| `S3_BUCKET` | Para fotos | — | Nombre del bucket privado |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Para fotos | — | Credenciales con `PutObject`/`GetObject`/`DeleteObject` |
| `S3_ENDPOINT` | No | — | Solo R2/MinIO: `https://<account_id>.r2.cloudflarestorage.com` |
| `S3_FORCE_PATH_STYLE` | No | `false` | `true` para MinIO |
| `MAX_FILE_SIZE_BYTES` | No | `2097152` | Tamaño máximo de una foto (2 MB) |
| `NOMINATIM_BASE_URL` | No | `https://nominatim.openstreetmap.org` | Servidor de geocodificación |
| `NOMINATIM_USER_AGENT` | No (recomendada) | `marketplace-servicios-api/1.0` | Identifica a la app ante Nominatim; pon un contacto |
| `EXTERNAL_SERVICE_TIMEOUT_MS` | No | `5000` | Timeout de llamadas a servicios externos |
| `SOCKET_DEMO_URL` | No | `http://localhost:<PORT>` | Servidor al que se conecta `npm run socket:demo` |
| **Producción** | | | |
| `API_PUBLIC_URL` | En producción | `APP_URL` → `http://localhost:<PORT>` | URL pública de esta API: Swagger `servers` y callback de Google |
| `FRONTEND_URL` | No | `APP_URL` | Cliente en otro dominio: enlaces de correo y redirects tras Google |
| `CORS_ORIGINS` | Con cliente en otro dominio | dev: `http://localhost:*`; prod: ninguno | Orígenes permitidos, separados por comas. Nunca `*` |
| `COOKIE_SAMESITE` | No | dev `lax`, prod `none` | `lax`, `strict` o `none` para la cookie `token` |
| `COOKIE_SECURE` | No | `true` en producción | Cookies (`token` y `state` de Google) solo por HTTPS. Con `SameSite=None` siempre es `true` |
| `TRUST_PROXY` | En producción detrás de proxy | `false` | `app.set('trust proxy')`: `true`, número de saltos (`1`) o IPs |

Si faltan las variables de S3/R2 el servidor arranca igual: las operaciones de archivos responden `503 STORAGE_NOT_CONFIGURED`. Socket.IO no necesita variables propias.

`JWT_EXPIRES_IN` aparece comentada en la plantilla, pero el código no la lee: el JWT dura 1 h fija.

## Estructura

```
marketplaceServicios.api/
├── src/
│   ├── config/          # logger (pino), passport (Google) y runtime (CORS, cookies, proxy y URLs públicas)
│   ├── constants/       # códigos HTTP y límites de subida (uploads.ts)
│   ├── controllers/     # API (*.controller.ts) y vistas (*-views.controller.ts, view-helpers.ts)
│   ├── docs/            # definición base de OpenAPI
│   ├── middleware/      # auth, roles, ownership, subida (multer), sesión de vistas, logs, errores
│   ├── models/          # Mongoose: Usuario, Proveedor, Servicio, Booking, Review, OneTimeToken, File
│   ├── realtime/        # Socket.IO: io.ts (emisión) e index.ts (servidor, auth, booking:join)
│   ├── routes/          # rutas /api (con bloques @openapi) y vistas
│   ├── schemas/         # Zod
│   ├── scripts/         # seed.ts (datos de prueba) y socket-demo.ts
│   ├── services/        # auth, bookings, reviews, cuenta, tokens, correo, storage (S3/R2), files, geocode.client
│   ├── utils/           # image-signature.ts (magic bytes)
│   ├── app.ts           # Express y montaje de rutas
│   └── index.ts         # validación de env, conexión a Mongo, arranque, Socket.IO y apagado ordenado
├── seed/assets/         # imagen de ejemplo que sube el seed
├── views/               # Handlebars: layouts, partials, auth, services, bookings, errors
├── .env.example
├── .nvmrc               # versión de Node (la usa el CI)
├── Dockerfile           # imagen de producción (multi-stage, usuario sin privilegios)
├── .dockerignore        # deja fuera .env, node_modules y dist
├── package.json
└── tsconfig.json

.github/workflows/ci.yml # CI en la raíz del repo
```

## Endpoints

La lista completa, con schemas y "Try it out", está en **`/docs`**. Resumen (todo bajo `/api`):

| Recurso | Rutas |
|---|---|
| Auth | `POST /auth/register`, `/auth/login`, `/auth/logout`, `GET /auth/me`, `GET /auth/google` |
| Cuenta | `/auth/verify-email`, `/auth/resend-verification`, `/auth/forgot-password`, `/auth/reset-password` |
| Usuarios | `/users` |
| Proveedores | `/suppliers` (perfil del proveedor), `POST /suppliers/:id/photos`, `POST /suppliers/:id/geocode` |
| Archivos | `GET /files/:id/download`, `DELETE /files/:id` |
| Servicios | `/services` (listado público; alta y edición por su proveedor) |
| Reservas | `/bookings` (el cliente crea y cancela; el proveedor acepta, rechaza y completa) |
| Reseñas | `/reviews` (sobre una booking completada) |

Una ruta fuera de `/api` que no existe devuelve una página 404 HTML; dentro de `/api` la respuesta es JSON.

Fuera de `/api` hay dos health checks sin auth, que no escriben en el log de peticiones:

| Ruta | Para qué | Respuesta |
|---|---|---|
| `GET /health` | *Liveness*: el proceso responde | siempre `200 { status: "ok", uptime }` |
| `GET /health/ready` | *Readiness*: puede atender (Render, Docker `HEALTHCHECK`) | `200 { status: "ready", db: "up", uptime }` con MongoDB conectado; `503 { status: "not_ready", db: "down" }` si no |

## Interfaz web: qué puede hacer cada rol

Todo lo que guarda la base se ve y se gestiona desde las vistas Handlebars, sin Postman. Las reglas son **las mismas que la API**: las de reservas y reseñas viven en `services/bookings.service.ts` y `services/reviews.service.ts`, que usan tanto `/api` como las vistas.

| Rol | Qué ve y qué puede hacer |
|---|---|
| **Visitante** | Catálogo `/servicios` con búsqueda, filtros (categoría, tipo de precio, solo disponibles) y orden (precio, mejor calificados). Detalle del servicio con calificación promedio, reseñas, datos del proveedor y sus fotos. Directorio `/proveedores` y perfil público (descripción, experiencia, zonas, ubicación en mapa, fotos, servicios y reseñas) |
| **Cliente** | Todo lo anterior, más: solicitar un servicio (correo verificado). En *Mis solicitudes*: filtrar por estado, editar detalles mientras está pendiente, cancelar, **calificar con 1–5 estrellas y comentario cuando está completada**, y editar o borrar su reseña. Quitar del historial las solicitudes finalizadas |
| **Proveedor** | *Mi panel* (`/panel`): resumen de solicitudes y reseñas, **publicar servicios** (`/servicios/nuevo`), editarlos, activarlos o desactivarlos y eliminarlos. Editar su perfil (descripción, experiencia, zonas, disponibilidad), subir y borrar fotos de trabajos (S3/R2) y ubicarse en el mapa (Nominatim). En *Solicitudes recibidas*: aceptar, rechazar y marcar como completada. Avisos en vivo (Socket.IO) de solicitudes nuevas o con cambios |
| **Admin** | `/admin`: conteos de toda la base, usuarios (verificación, Google, **cambiar rol**, eliminar), proveedores, todos los servicios (también inactivos) y moderación de reseñas. Puede crear perfiles y servicios a nombre de un proveedor, editar cualquiera y gestionar cualquier solicitud |
| **Todos con sesión** | *Mi cuenta* (`/mi-cuenta`): ver todos sus datos (rol, verificación, Google, fecha de alta, solicitudes y reseñas) y editar nombre, apellido, teléfono, ciudad y foto de perfil (URL). Eliminar la cuenta (si es proveedor, también se ocultan su perfil y servicios) |

**¿Quién crea servicios?** Solo los **proveedores con perfil** y el **admin**. Una cuenta de proveedor se crea marcando *"Quiero ofrecer servicios"* en `/registro`, o el admin cambia el rol desde `/admin`. Después, en `/proveedores/nuevo`, se crea el perfil, y desde ahí se publica con el botón **+ Publicar servicio** (en el catálogo y en el panel).

**¿Quién califica?** Solo el **cliente** que hizo la solicitud, con el **correo verificado**, cuando el proveedor la marcó como **completada**. Se permite una reseña por solicitud. La calificación promedio de cada servicio y de cada proveedor se calcula con todas sus reseñas y aparece en el catálogo, en el detalle y en el perfil.

**Avisos.** Tras cada acción, la página muestra un aviso (`?aviso=CODIGO`). El texto sale de un diccionario fijo en `controllers/view-helpers.ts`; nunca se toma de la URL.

## Usuarios de prueba

`npm run seed` llena la app con datos de demostración en la zona metropolitana de Guadalajara, o los actualiza si ya existen. Es idempotente (correrlo dos veces no duplica nada), no borra nada y no envía correos.

**Admin:** la cuenta real `estebangmzv@gmail.com` (se cambia con `SEED_ADMIN_EMAIL`). Su contraseña **no** está en el repo:
- Si la cuenta ya existe, el seed solo le pone `rol: admin` y la marca como verificada. Conserva su contraseña.
- Si no existe, la crea con una contraseña aleatoria que nadie conoce. Para entrar usa *¿Olvidaste tu contraseña?* o *Continuar con Google*.
- Con `SEED_ADMIN_PASSWORD` (mín. 8 caracteres, solo en tu `.env`) se fija la contraseña.

**Cuentas de demo**, todas con la contraseña `Seed1234!`:

| Correo | Rol | Qué tiene |
|---|---|---|
| `proveedor@seed.example.com` | proveedor | Pedro Hernández, plomero. 4 servicios, ubicación, foto de trabajo (si hay S3/R2) y solicitudes pendientes |
| `jorge.electricista@seed.example.com` | proveedor | Electricidad, Zapopan |
| `laura.carpinteria@seed.example.com` | proveedor | Carpintería, Tlaquepaque |
| `mariana.limpieza@seed.example.com` | proveedor | Limpieza, Zapopan |
| `raul.jardineria@seed.example.com` | proveedor | Jardinería, Tlajomulco. Tiene un servicio **inactivo** |
| `arturo.construccion@seed.example.com` | proveedor | Construcción, Tonalá. Tiene una reseña de 2★ |
| `daniela.tecnologia@seed.example.com` | proveedor | Tecnología, Guadalajara |
| `fernando.reparaciones@seed.example.com` | proveedor | Línea blanca y cerrajería. **No disponible** y sin ubicación |
| `cliente@seed.example.com` | cliente | Carla Ramírez. Solicitudes en varios estados y **una completada sin reseña** para probar calificar |
| `sofia.martinez@`, `diego.lopez@`, `ana.garcia@`, `luis.hernandez@`, `valeria.castro@seed.example.com` | cliente | Historial de solicitudes y reseñas |
| `noverificado@seed.example.com` | cliente | Correo **sin verificar**: no puede solicitar ni calificar |

En total: 8 perfiles de proveedor, 28 servicios (27 activos) en las 8 categorías, 30 solicitudes (19 completadas, 4 pendientes, 3 aceptadas, 2 rechazadas y 2 canceladas) con fechas repartidas en los últimos 3 meses, y 18 reseñas de 2 a 5 estrellas.

**Si S3/R2 está configurado:** sube `seed/assets/trabajo-ejemplo.png` (PNG de 448 bytes) como foto de Pedro, con el mismo flujo que `POST /api/suppliers/:id/photos` (magic bytes, key `uuid.png`, metadatos en `files`). No la duplica si ya existe. Sin storage solo deja un warn y sigue.

Volver a correr el seed restablece la contraseña, el rol y la verificación de las cuentas `@seed.example.com`. Las solicitudes y reseñas que ya existen no se tocan. Con `NODE_ENV=production` se niega a correr, salvo que `SEED_ALLOW_PRODUCTION=true`.
El dominio `@seed.example.com` no existe: los correos a esas cuentas solo se ven en Ethereal o Mailtrap.

## Documentación de la API (Swagger)

| URL | Contenido |
|---|---|
| `GET /docs` | Swagger UI interactivo |
| `GET /docs/openapi.json` | La especificación OpenAPI 3 en JSON (para Postman, generadores, etc.) |

**Cómo usar "Authorize"**
1. Ejecuta `POST /auth/login` desde la misma página y copia el `token` de la respuesta.
2. Pulsa **Authorize** y pega el token, sin la palabra `Bearer`.
3. Las rutas con candado enviarán `Authorization: Bearer <token>`. El token se conserva al recargar la página (`persistAuthorization`).

**Cómo se genera**
- Se usa `swagger-jsdoc`.
- Los schemas compartidos (Usuario sin password, Proveedor, Servicio, Booking, Review, errores y respuestas comunes) y el esquema `bearerAuth` están en `src/docs/openapi.ts`. Los enums de categorías, tipos de precio y estados de booking se importan de los modelos.
- Cada endpoint se documenta con un bloque `@openapi` justo encima de su `router.<método>(...)`, en `src/routes/*.routes.ts`.

Funciona en desarrollo (`npm run dev` lee `src/routes/*.ts`) y tras `npm run build` + `npm start` (lee `dist/routes/*.js`; `tsc` conserva los comentarios).
Si un bloque `@openapi` tiene un error de YAML, la API arranca igual: el error queda en el log (`[docs] No se pudo generar la especificación OpenAPI`) y `/docs` muestra solo la parte base.

> Nota: cuando el body o los parámetros no pasan la validación Zod, el middleware `validate` responde **404** con `"Datos invalidos"` y `details`. Así está documentado porque así se comporta el código.

## Correos: verificación y recuperación de contraseña

### Endpoints

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `POST` | `/api/auth/verify-email` | — | `{ token }` → marca el correo como verificado. También acepta `GET ?token=` |
| `POST` | `/api/auth/resend-verification` | JWT | Reenvía el correo de verificación (máx. 1 por minuto → `429`) |
| `POST` | `/api/auth/forgot-password` | — | `{ correo }` → **siempre** `200` con el mismo mensaje, exista o no la cuenta |
| `POST` | `/api/auth/reset-password` | — | `{ token, password }` → cambia la contraseña (mín. 8 caracteres) |
| `GET` | `/api/auth/me` | JWT | Incluye `emailVerified` |

Los enlaces de los correos abren páginas HTML: `/verificar-email?token=…` y `/restablecer-password?token=…`.
También existe `/olvide-password` (enlazada desde el login).

Token inválido, usado o expirado → `400` con `error.code = "INVALID_TOKEN"`.

### Tokens

- 32 bytes aleatorios en hex. En la base solo se guarda su `sha256`, el propósito, la expiración y si ya se usó.
- Son de **un solo uso** y pedir uno nuevo invalida los anteriores del mismo tipo.
- Vigencia: `VERIFY_EMAIL_TTL_HOURS` (24 h por defecto) y `RESET_PASSWORD_TTL_MINUTES` (30 min por defecto).
- Nunca se escriben en los logs.

### Correos que envía la app

| Correo | Evento | Destinatario |
|---|---|---|
| Verifica tu correo | Registro con correo y contraseña (`POST /api/auth/register`, `/registro`) y `POST /api/auth/resend-verification` | El usuario que se registró |
| Restablece tu contraseña | `POST /api/auth/forgot-password` (y `/olvide-password`) con un correo que exista | El dueño de esa cuenta |
| Tu solicitud fue aceptada | `PUT /api/bookings/:id` cambia el estado de `pendiente` a `aceptada` | El cliente de la booking (`booking.usuario.correo`) |
| Servicio completado | `PUT /api/bookings/:id` cambia el estado de `aceptada` a `completada` | El cliente de la booking (`booking.usuario.correo`) |

Rechazar o cancelar una booking no envía correo. En todos los casos, si el envío falla la respuesta del API no cambia y en la consola queda un warn `[mail] Falló el envío ...`.

### Cómo ver los correos en desarrollo

**Opción 1: Ethereal (sin configurar nada).** Deja `SMTP_HOST` vacío. Al primer envío la app crea una cuenta de prueba y en la consola aparece:

```
[mail] Transporte Ethereal (pruebas). Bandeja: https://ethereal.email/login  usuario: xxxx@ethereal.email
[mail] Enviado "Verifica tu correo" a j***@example.com · vista previa: https://ethereal.email/message/...
```

Abre la URL de *vista previa* para ver el correo y hacer clic en el enlace. Los correos **no** llegan al destinatario real.
La cuenta cambia cada vez que reinicias el servidor.

**Opción 2: Mailtrap.** Crea un inbox en *Email Testing* y copia sus credenciales SMTP al `.env`:

```
SMTP_HOST=sandbox.smtp.mailtrap.io
SMTP_PORT=2525
SMTP_USER=<usuario del inbox>
SMTP_PASS=<password del inbox>
```

Los correos aparecen en ese inbox de Mailtrap.

Si el envío falla (SMTP caído, credenciales malas), la petición **responde igual** y en la consola queda un `[mail] Falló el envío ...` con nivel warn.

### Qué puede hacer un usuario sin verificar

Al registrarse con correo y contraseña la cuenta queda con `emailVerified: false`. Las cuentas creadas o vinculadas con Google, con un correo que Google confirma, quedan verificadas desde el inicio.

| Puede | No puede (403, `error.code = "EMAIL_NOT_VERIFIED"`) |
|---|---|
| Iniciar sesión, ver `/api/auth/me` | Crear reservas (`POST /api/bookings` y el botón "Solicitar servicio") |
| Ver servicios, proveedores y reseñas | Crear reseñas (`POST /api/reviews`) |
| Ver, editar y cancelar sus reservas existentes | |
| Editar su perfil, crear su perfil de proveedor y servicios | |
| Reenviar el correo de verificación y recuperar su contraseña | |

Restablecer la contraseña con el enlace del correo también marca el correo como verificado.

## Almacenamiento de archivos (S3 / Cloudflare R2)

`src/services/storage.service.ts` es el único módulo que crea el cliente S3. Expone `upload(buffer, key, contentType)`, `getSignedUrl(key, expiresSeconds)` (máx. 604800 s) y `deleteObject(key)`. El bucket es **privado**: los archivos se leen solo con URL firmada.

| Variable | Uso |
|---|---|
| `AWS_REGION` | Región del bucket (en R2 puede quedar vacía → `auto`) |
| `S3_BUCKET` | Nombre del bucket |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Credenciales con permisos mínimos |
| `S3_ENDPOINT` | Solo R2/MinIO: `https://<account_id>.r2.cloudflarestorage.com` |
| `S3_FORCE_PATH_STYLE` | `true` para MinIO; en S3 y R2 déjalo en `false` |

Si falta alguna, el servidor arranca (warn `[storage] Almacenamiento desactivado`) y cada operación responde **503** con `error.code = "STORAGE_NOT_CONFIGURED"`. Un fallo del proveedor responde **502** (`STORAGE_OPERATION_FAILED`).

**Amazon S3**
1. S3 → *Create bucket*, deja activado **Block all public access**.
2. IAM → *Users* → crea un usuario solo para la app y adjúntale esta política (cambia `<bucket>`):
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
       "Resource": "arn:aws:s3:::<bucket>/*"
     }]
   }
   ```
3. *Security credentials* → *Create access key* y copia el par a tu `.env` (nunca al repo).

**Cloudflare R2**
1. R2 → *Create bucket* (por defecto es privado; no actives el acceso público).
2. R2 → *Manage API tokens* → *Create API token* con permiso **Object Read & Write**, limitado a ese bucket.
3. Copia el *Access Key ID*, el *Secret Access Key* y el endpoint `https://<account_id>.r2.cloudflarestorage.com` a `.env`. Deja `AWS_REGION` vacía o en `auto`.

### Fotos de trabajos del proveedor

**Diseño:** las fotos viven en el bucket **privado** y se leen con **URL firmada**. La lectura es pública en el catálogo (no pide JWT); la escritura siempre pide JWT y ser dueño del proveedor o admin. El binario nunca se guarda en el disco del servidor (multer `memoryStorage`) ni en Mongo: la colección `files` solo guarda metadatos (`key`, `originalName`, `mimeType`, `size`, `owner`, `supplier`, `isDeleted`, timestamps).

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `POST` | `/api/suppliers/:id/photos` | JWT, dueño o admin | multipart, un archivo en el campo `file` → `201` con metadatos + `url` (firmada, 15 min) |
| `GET` | `/api/suppliers/:id` | — | Incluye `fotos: [{ _id, originalName, mimeType, size, owner, supplier, createdAt, url }]` |
| `GET` | `/api/files/:id/download` | — | `302` a una URL firmada de 60 s |
| `DELETE` | `/api/files/:id` | JWT, dueño o admin | Borra el objeto del storage y marca el registro `isDeleted` → `204`. `404` si no existe |

- Límites en `src/constants/uploads.ts`: `MAX_FILE_SIZE_BYTES` (env, 2 MB por defecto) y tipos `image/jpeg`, `image/png`, `image/webp`.
- El tipo se valida por **magic bytes** (`src/utils/image-signature.ts`); se ignoran la extensión y el Content-Type del cliente.
- La key es `suppliers/<proveedorId>/<uuid>.<ext>`; el nombre del usuario solo se guarda como metadato (sin rutas).
- Si el storage falla al borrar, responde `502` y el registro no se toca. Si falta configurar el storage, `GET /suppliers/:id` responde igual con `url: null`.
- El campo antiguo `Proveedor.fotosTrabajos` (URLs libres) queda como heredado.

| Status | `error.code` | Cuándo |
|---|---|---|
| 400 | `FILE_REQUIRED` | No hay archivo en `file`, o hay más de uno / otro campo |
| 400 | `INVALID_UPLOAD` | Multipart mal formado o fuera de límites |
| 413 | `FILE_TOO_LARGE` | Supera `MAX_FILE_SIZE_BYTES` |
| 422 | `INVALID_FILE_TYPE` | El contenido no es JPEG, PNG ni WEBP |
| 502 / 503 | `STORAGE_OPERATION_FAILED` / `STORAGE_NOT_CONFIGURED` | Problemas de S3/R2 |

```bash
curl -X POST http://localhost:3000/api/suppliers/<id>/photos \
  -H "Authorization: Bearer <token>" -F "file=@trabajo.jpg"
```

### Límites de archivos

Definidos en un solo lugar: `src/constants/uploads.ts`.

| Límite | Valor | Si se excede |
|---|---|---|
| Tamaño por archivo | `MAX_FILE_SIZE_BYTES` (env), por defecto **2097152** (2 MB) | `413 FILE_TOO_LARGE` |
| Tipos | `image/jpeg`, `image/png`, `image/webp`, validados por **magic bytes** | `422 INVALID_FILE_TYPE` |
| Archivos por petición | 1, en el campo `file` | `400 FILE_REQUIRED` |
| Campos / partes multipart | 5 campos, 6 partes, 1 KB por campo | `400 INVALID_UPLOAD` |
| Almacenamiento | Solo memoria (multer `memoryStorage`) → S3/R2. Nada en disco ni en Mongo | — |

### Públicos vs privados

| Qué | Acceso | Cómo |
|---|---|---|
| Objetos en el bucket | **Privados** (Block public access / R2 sin acceso público) | Nunca hay URL pública directa; no se envía ACL |
| Ver fotos del catálogo | **Público** (sin JWT) | `GET /api/suppliers/:id` → `fotos[].url` firmada de **15 min**; `GET /api/files/:id/download` → `302` a URL firmada de **60 s** |
| Subir fotos | JWT + dueño del proveedor o admin | `POST /api/suppliers/:id/photos` |
| Borrar fotos | JWT + dueño del proveedor o admin | `DELETE /api/files/:id` |
| Metadatos (`files`) | No se exponen `key` ni rutas internas | La respuesta solo trae `_id`, `originalName`, `mimeType`, `size`, `owner`, `supplier`, `createdAt`, `url` |

Las URLs firmadas caducan: el frontend debe volver a pedir `GET /api/suppliers/:id` (o usar `/files/:id/download`) en vez de guardarlas.

## Geocodificación del proveedor (Nominatim / OpenStreetMap)

`src/services/geocode.client.ts` es el **único** módulo que hace HTTP al geocoder. Usa `fetch` nativo con timeout y mapea la respuesta a `{ lat, lon, displayName }`: la respuesta cruda de Nominatim nunca se reenvía.

**Flujo elegido (opción B): endpoint explícito.** Crear o editar un proveedor **no** llama a Nominatim, así una caída externa no bloquea esos endpoints y se respeta el límite de 1 petición/segundo del servicio público.

| Método | Ruta | Auth | Descripción |
|---|---|---|---|
| `POST` | `/api/suppliers/:id/geocode` | JWT, dueño o admin | Body opcional `{ "query": "Av. Patria 100, Zapopan" }`. Sin `query` usa `"<primera zonaCobertura>, <ciudad del usuario>"`. Guarda `ubicacion` y responde `200` con el proveedor |

`ubicacion` = `{ lat, lng, displayName, query, geocodedAt }`. Aparece en `GET /api/suppliers` y `/:id`. No se puede enviar en el alta/edición (Zod la descarta).

**Configuración** (todas opcionales):

| Variable | Por defecto | Uso |
|---|---|---|
| `NOMINATIM_BASE_URL` | `https://nominatim.openstreetmap.org` | Cambia a tu propia instancia o a otro servidor compatible |
| `NOMINATIM_USER_AGENT` | `marketplace-servicios-api/1.0` | Pon el nombre de la app y un contacto: la [política de uso](https://operations.osmfoundation.org/policies/nominatim/) lo exige |
| `EXTERNAL_SERVICE_TIMEOUT_MS` | `5000` | Timeout total de la llamada (conexión + cuerpo) |

No necesita API key. El cliente espacia las llamadas al menos 1 s dentro del proceso. Si muestras las coordenadas o el `displayName`, incluye la atribución "© OpenStreetMap contributors".

**Qué pasa si no responde**

| Situación | Status | `error.code` |
|---|---|---|
| Timeout, red caída, 5xx o 429 de Nominatim | **503** | `EXTERNAL_SERVICE_ERROR` |
| Respuesta inválida (no JSON, forma inesperada, coordenadas fuera de rango, otro 4xx) | **502** | `EXTERNAL_SERVICE_ERROR` |
| Nominatim responde bien pero sin resultados | 422 | `GEOCODE_NO_RESULTS` |
| No hay `query`, zona ni ciudad | 400 | `GEOCODE_QUERY_REQUIRED` |

En todos los fallos la `ubicacion` guardada no cambia, la respuesta no trae stack ni detalles del proveedor (`{ error: { message, code, requestId } }`) y el log `[geocode]` registra `reqId`, `durationMs`, `status` y `outcome` (`timeout`, `network_error`, `http_error`, `invalid_response`). El texto buscado no se loguea, solo su longitud.

## Tiempo real (Socket.IO)

Socket.IO corre en el **mismo puerto** que la API (`http://localhost:3000`). Los eventos **solo avisan**: la fuente de verdad sigue siendo REST (al recibir un evento, vuelve a pedir `GET /api/bookings/:id`). Se emiten desde `src/services/bookings.service.ts` **después** de guardar en Mongo, tanto desde la API como desde las vistas HTML. Un fallo al emitir no cambia la respuesta REST ni los correos de "aceptada"/"completada".

| Evento | Dirección | Quién recibe | Payload ejemplo | Acción API que lo dispara |
|---|---|---|---|---|
| `booking:created` | servidor → cliente | `user:<id>` del usuario dueño del servicio (el proveedor) | `{ "bookingId": "665f…", "status": "pendiente", "serviceId": "665e…", "at": "2026-11-30T01:53:54.715Z" }` | `POST /api/bookings` (y "Solicitar servicio" en `/servicios/:id`) |
| `booking:updated` | servidor → cliente | `user:<clienteId>`, `user:<id del usuario proveedor>` y la room `booking:<id>` | `{ "bookingId": "665f…", "status": "aceptada", "previousStatus": "pendiente", "serviceId": "665e…", "at": "…" }` | `PUT /api/bookings/:id` que cambia el estado a `aceptada`, `rechazada`, `completada` o `cancelada` |
| `booking:join` | cliente → servidor (con ack) | — | envía `{ "bookingId": "665f…" }` → ack `{ "ok": true }` o `{ "ok": false, "code": "NOT_FOUND" }` | Opcional: suscribirse a una booking concreta |

- Editar solo detalles (descripción, dirección, fecha) o una transición rechazada (`409`) **no** emite nada.
- El payload nunca lleva nombres, correos, direcciones ni tokens. Un socket en varias rooms recibe cada evento una sola vez.

**Cómo conectar**

```js
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', { auth: { token: '<JWT de POST /api/auth/login>' } });

socket.on('connect_error', (err) => {
  // err.message === 'UNAUTHORIZED', err.data = { code: 'UNAUTHORIZED', message: 'Token inválido o expirado' }
});
socket.on('booking:created', (e) => console.log('Nueva solicitud', e.bookingId));
socket.on('booking:updated', (e) => console.log(e.bookingId, e.previousStatus, '→', e.status));

const ack = await socket.emitWithAck('booking:join', { bookingId: '665f…' }); // { ok: true }
```

**Auth.** El handshake acepta el JWT en `auth.token`, en `Authorization: Bearer <token>` o en la cookie `token` (las vistas ya la tienen). Se valida con la misma función que `requireAuth` (`resolveUserFromToken`): firma, expiración y usuario existente y no eliminado. Si falla, la conexión se rechaza con `connect_error` y `code: "UNAUTHORIZED"`. Al conectar, el socket entra automáticamente a `user:<suId>`.

**`booking:join`.** Mismo permiso que `GET /api/bookings/:id` (cliente dueño, proveedor del servicio o admin). El token se revalida en cada join.

| `code` del ack | Cuándo |
|---|---|
| `INVALID_PAYLOAD` | `bookingId` falta o no es un ObjectId |
| `NOT_FOUND` | No existe, está borrada o no tienes relación con ella (no se revela cuál) |
| `UNAUTHORIZED` | El token expiró o el usuario se eliminó después de conectar |
| `INTERNAL_ERROR` | Error de base de datos |

**CORS y producción.** Mismos orígenes que la API (`CORS_ORIGINS`, con credenciales). Como el upgrade a WebSocket no pasa por CORS, el servidor también revisa la cabecera `Origin` del handshake: un origen no permitido se rechaza (`connect_error`). Los clientes sin `Origin` (Node, Postman) no se ven afectados.

- URL: la misma de la API, path por defecto `/socket.io/`. En producción con HTTPS el cliente se conecta con `https://api.<tu-dominio>` y Socket.IO usa `wss://` automáticamente.
- Desde otro dominio con la cookie: `io('https://api.<tu-dominio>', { withCredentials: true })`. Con token: `auth: { token }` (no necesita cookie).
- El proxy/plataforma debe permitir **WebSocket upgrade** (Render, Railway y Fly lo hacen; en Nginx: `proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";` en `location /socket.io/`). Si hay varias instancias, hace falta sticky sessions o un adapter (hoy se asume una sola).

### Probar sockets sin frontend

**Opción 1: `npm run socket:demo` (recomendada)**

1. `npm run seed` (crea `cliente@seed…`, `proveedor@seed…` y el servicio *Reparación de fugas de agua*).
2. En una terminal: `npm run dev`.
3. En otra terminal: `npm run socket:demo`.

La demo usa la API real y muestra, en orden:

1. `connect_error UNAUTHORIZED` al conectar sin token (esperado).
2. Login de proveedor y cliente (`POST /api/auth/login`) y un socket conectado por cada uno.
3. El cliente hace `POST /api/bookings` → **[proveedor] ← booking:created**.
4. `booking:join` → ack `{ ok: true }`; con un id inválido → `{ ok: false, code: "INVALID_PAYLOAD" }`.
5. El proveedor hace `PUT` con `estado: "aceptada"` y luego `"completada"` → **[cliente] y [proveedor] ← booking:updated** (y salen los correos de siempre).

Crea una booking nueva cada vez que corre (no toca la del seed). Con `npm run socket:demo -- --listen` solo conecta y escucha, para disparar las acciones a mano desde Swagger o Postman. Otro servidor: `SOCKET_DEMO_URL=http://host:puerto`.

**Opción 2: Postman (Socket.IO request)**

1. Obtén un JWT con `POST /api/auth/login` (`proveedor@seed.example.com` / `Seed1234!`).
2. *New → Socket.IO*, URL `http://localhost:3000`. En *Settings*, versión de cliente **v4**. En *Handshake → Auth* (o *Headers*: `Authorization: Bearer <token>`) agrega `{ "token": "<JWT>" }`.
3. *Connect*. Sin token o con uno inválido verás el error `UNAUTHORIZED`.
4. En *Events* agrega los listeners `booking:created` y `booking:updated`.
5. Desde Swagger/otra pestaña, como cliente: `POST /api/bookings` con el servicio *Reparación de fugas de agua* → llega `booking:created`. Como proveedor: `PUT /api/bookings/:id { "estado": "aceptada" }` → llega `booking:updated`.
6. Para `booking:join`: en *Message* escribe el evento `booking:join`, el cuerpo `{ "bookingId": "<id>" }` y activa *Ack*.

## Logs

Hay un único logger, con pino, en `src/config/logger.ts`. En `src/` no queda ningún `console.*`.

| Variable | Efecto |
|---|---|
| `LOG_LEVEL` | `trace`, `debug`, `info` (por defecto), `warn`, `error`, `fatal` o `silent` |
| `NODE_ENV=production` | JSON en una línea por evento, listo para un agregador de logs |
| Sin `NODE_ENV=production` | Salida legible con `pino-pretty` (dependencia de desarrollo) |

**Cada petición** genera una línea con `reqId`, `method`, `url`, `status` y `durationMs`. El nivel depende del status: `info` para 2xx y 3xx, `warn` para 4xx y `error` para 5xx.

```json
{"level":30,"module":"http","reqId":"c412b728-…","method":"GET","url":"/servicios","status":200,"durationMs":80.96,"msg":"GET /servicios 200 80.96ms"}
```

**Request id**
- Si la petición trae un `X-Request-Id` válido (hasta 128 caracteres `A-Z a-z 0-9 . _ : -`), se usa ese; si no, se genera un UUID.
- El id se devuelve en la cabecera de respuesta `X-Request-Id`, expuesta por CORS.
- Todos los logs que ocurren durante la petición llevan el mismo `reqId`, incluidos los de los services y los correos enviados en segundo plano.

**Errores**
- El `errorHandler` registra el error con su stack y el `reqId`.
- La respuesta nunca incluye el stack. Los 500 devuelven `{ "error": { "message", "requestId" } }`, para que quien reporte un error pueda dar el id.

**Datos sensibles**
- En cualquier objeto logueado se reemplazan por `[REDACTED]` las contraseñas, los tokens (`token`, `tokenHash`, `jwt`, `secret`…), `authorization`, las cookies y `body`.
- En las URLs se redactan los parámetros `token`, `code`, `state` y `password`, por ejemplo `/verificar-email?token=[REDACTED]`.
- Los correos aparecen enmascarados (`e***@dominio`).

## Producción

Pasos para publicar: **[docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)**.

### Qué cambia con `NODE_ENV=production`
- Logs en JSON, una línea por evento (sin `pino-pretty`).
- Cookie `token` con `SameSite=None; Secure`: el navegador la envía también a un cliente en otro dominio, pero **solo por HTTPS** (por HTTP no se guarda y el login "no funciona"). En desarrollo sigue `SameSite=Lax`.
- CORS solo para `CORS_ORIGINS`; POST/PUT/PATCH/DELETE desde otro origen → `403 ORIGIN_NOT_ALLOWED` (protección CSRF, ver abajo).
- Swagger no anuncia `localhost`; si falta `API_PUBLIC_URL` o `APP_URL`/`FRONTEND_URL`, el arranque deja un `warn`.
- Sin SMTP no se envía correo (no hay Ethereal).
- `npm run seed` queda bloqueado (salvo `SEED_ALLOW_PRODUCTION=true`).

### Arranque y apagado
- Si falta `JWT_SECRET` o `MONGODB_URI`, el proceso termina con código `1` y dice qué variable falta.
- Si no puede conectar a MongoDB, termina con código `1` (la plataforma lo reinicia) en lugar de quedarse vivo sin servir.
- Con `SIGTERM`/`SIGINT` (lo que manda Docker o la plataforma al redesplegar) deja de aceptar conexiones, cierra Socket.IO y MongoDB, y sale con `0`. Si tarda más de 10 s, fuerza la salida.
- Se desactiva la cabecera `X-Powered-By`.

### Detrás de un proxy HTTPS
Render, Railway, Fly, Nginx, etc. terminan el TLS y reenvían por HTTP. Configura `TRUST_PROXY=1` para que Express lea `X-Forwarded-Proto`/`X-Forwarded-For` (IP real en logs, `req.protocol`, chequeo de origen). MongoDB Atlas: permite la IP de salida de la plataforma en *Network Access*.

### Variables que cambian en producción
Se configuran en el panel de la plataforma, nunca en el repo. Valores de ejemplo con marcadores:

| Variable | Desarrollo | Producción |
|---|---|---|
| `NODE_ENV` | `development` | `production` |
| `API_PUBLIC_URL` | vacía (`http://localhost:3000`) | `https://api.<tu-dominio>` |
| `APP_URL` | `http://localhost:3000` | `https://api.<tu-dominio>` (las vistas viven en el mismo servidor) |
| `FRONTEND_URL` | vacía | `https://<tu-frontend>` si hay cliente separado; si no, vacía |
| `CORS_ORIGINS` | vacía (acepta `localhost:*`) | `https://<tu-frontend>` (varios: separados por comas) |
| `GOOGLE_CALLBACK_URL` | vacía o `http://localhost:3000/api/auth/google/callback` | vacía (se deriva de `API_PUBLIC_URL`) o `https://api.<tu-dominio>/api/auth/google/callback`; registrarla igual en Google Cloud Console |
| `TRUST_PROXY` | vacía | `1` |
| `COOKIE_SAMESITE` / `COOKIE_SECURE` | vacías (`lax`, sin `Secure`) | vacías (`none` + `Secure`); requiere HTTPS |
| `JWT_SECRET`, `MONGODB_URI`, `SMTP_*`, `GOOGLE_CLIENT_*`, `AWS_*`/`S3_*` | de desarrollo | **distintas** a las de desarrollo |

**A dónde apuntan los enlaces.** Los correos (`/verificar-email?token=…`, `/restablecer-password?token=…`, `/mis-solicitudes`) y los redirects después de Google (`/servicios`, `/login?error=google`) usan `FRONTEND_URL` y, si no existe, `APP_URL`. Si usas `FRONTEND_URL`, el cliente tiene que tener esas rutas y llamar a `POST /api/auth/verify-email` / `POST /api/auth/reset-password` con el `token` de la query. No hay `localhost` fijo en el código: solo se usa como respaldo cuando faltan las variables (y en producción eso deja un `warn`).

**Cliente en otro dominio.** El origen debe estar en `CORS_ORIGINS`, y el cliente debe mandar la cookie: `fetch(url, { credentials: 'include' })`, `axios` con `withCredentials: true`, Socket.IO con `withCredentials: true`. Alternativa sin cookies: `Authorization: Bearer <token>` (el `token` lo devuelve `POST /api/auth/login`).

**Protección CSRF.** Con `SameSite=None` el navegador mandaría la cookie desde cualquier sitio. Por eso todo POST/PUT/PATCH/DELETE (API y formularios de las vistas) se acepta solo si `Origin`/`Referer` es el propio servidor (`APP_URL`, `API_PUBLIC_URL` o el mismo host) o está en `CORS_ORIGINS`; si no, `403 { code: "ORIGIN_NOT_ALLOWED" }`. Las peticiones sin `Origin` ni `Referer` (curl, Postman, apps móviles) pasan igual que antes.

### Docker
El `Dockerfile` está en `marketplaceServicios.api/`. Es multi-stage (compila TypeScript, instala solo dependencias de producción), usa `node:24-bookworm-slim` (glibc, por `bcrypt`), corre como el usuario `node` y trae `HEALTHCHECK` contra `/health/ready`. La imagen **no** incluye `.env`: las variables se pasan al ejecutar.

```bash
cd marketplaceServicios.api
docker build -t marketplace-servicios-api .
docker run --rm --env-file .env -e NODE_ENV=production -p 3000:3000 marketplace-servicios-api
curl http://localhost:3000/health/ready
```

El seed se puede correr dentro del contenedor (contra una base que no sea la real):

```bash
docker run --rm --env-file .env -e SEED_ALLOW_PRODUCTION=true marketplace-servicios-api node dist/scripts/seed.js
```

### Desplegar sin Docker
Comando de build `npm ci && npm run build`, comando de arranque `npm start` (o `node dist/index.js`), Node 24 (`.nvmrc`), health check en `/health/ready`. Las variables se cargan en el panel de la plataforma, nunca en el repo. Para Render, ver *Despliegue en Render* más abajo.

### Despliegue en Render
> Guía completa paso a paso (Atlas, Render, secretos, Google, bucket, correo, CORS, seed, pruebas, protección de `main` y tag `entrega-final`): **[docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)**.

El despliegue lo dispara el pipeline: en cada **push a `main`**, cuando `verify` pasa, el job `deploy` hace `POST` al **Deploy Hook** de Render. Ni los pull requests, ni `develop`, ni las ejecuciones manuales despliegan.

**1. Crear el Web Service** (*New → Web Service* → conectar el repo de GitHub):

| Campo | Valor |
|---|---|
| Branch | `main` |
| Root Directory | `marketplaceServicios.api` |
| Runtime | Node (lee la versión de `.nvmrc` / `engines`: Node 24) |
| Build Command | `npm ci && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/health/ready` (*Settings → Health Checks*) |

> Si defines `NODE_ENV=production` en Render, `npm ci` también lo ve y **no instala las devDependencies** (TypeScript), así que `npm run build` falla. En ese caso usa como Build Command `npm ci --include=dev && npm run build`. La versión que corre sigue en modo producción, porque `NODE_ENV` se aplica al arrancar.

Render da su propio `PORT` (la app ya lo lee) y termina el HTTPS. Con el health check, Render solo manda tráfico a la nueva versión cuando `/health/ready` responde `200`. Si MongoDB no conecta, el proceso sale con código 1 y el deploy falla sin tirar la versión anterior.

**2. Auto-Deploy: desactivarlo.** En *Settings → Build & Deploy → Auto-Deploy* elige **Off**. Si lo dejas en *On Commit*, cada push a `main` despliega dos veces (una por Render y otra por el hook) y además sin esperar a que pase el CI. La opción *After CI Checks Pass* también evita desplegar código roto, pero entonces sobra el job `deploy`: usa una sola de las dos.

**3. Deploy Hook → secret de GitHub.** En Render: *Settings → Deploy Hook* → copiar la URL (`https://api.render.com/deploy/srv-…?key=…`). Esa URL **es una credencial**: quien la tenga puede desplegar. Nunca va en el repo, en el workflow ni en issues o PRs.
En GitHub: *Settings → Secrets and variables → Actions → New repository secret* → nombre `RENDER_DEPLOY_HOOK`, valor la URL. También puede ir como secret del environment `production` (*Settings → Environments → production*), que el job ya usa; ahí puedes además exigir aprobación manual antes de cada deploy.
El job no imprime la URL: GitHub enmascara el secret, el `curl` corre en silencio y solo se muestra el código HTTP y el id del deploy. Si el secret falta o Render responde algo distinto de 2xx, el job falla con un mensaje claro. Si la URL se filtra, en Render: *Deploy Hook → Regenerate*, y actualiza el secret.

**4. Dónde va cada cosa**

| Dónde | Qué |
|---|---|
| **GitHub → Actions secrets** | Solo `RENDER_DEPLOY_HOOK` |
| **Render → Environment** | Todas las variables de la app: `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `API_PUBLIC_URL=https://<servicio>.onrender.com`, `APP_URL`, `FRONTEND_URL` y `CORS_ORIGINS` si hay cliente aparte, `TRUST_PROXY=1`, `GOOGLE_*`, `SMTP_*`/`MAIL_FROM`, `AWS_*`/`S3_*`, `NOMINATIM_USER_AGENT`, `LOG_LEVEL`. Ver *Variables que cambian en producción* |
| **Repo** | Solo `.env.example`, con marcadores |

En MongoDB Atlas, *Network Access* tiene que permitir las IPs de salida de Render (en el plan gratuito, `0.0.0.0/0`, con un usuario de base con contraseña fuerte). En Google Cloud Console, registra `https://<servicio>.onrender.com/api/auth/google/callback`.

**Nota sobre el plan gratuito:** el servicio se duerme tras unos minutos sin tráfico, y la primera petición tarda en despertarlo (también los WebSockets).

### CI (GitHub Actions)
El workflow `.github/workflows/ci.yml` corre en cada **push** y **pull request** a `main` (y a `develop`, si se crea). También se puede lanzar a mano desde *Actions → CI → Run workflow*. Solo el job `deploy` despliega, y solo en push a `main`.

| Job | Qué hace | Depende de |
|---|---|---|
| `verify` | `npm ci` → `typecheck` → `lint` (si existe) → `test` (si hay tests reales) → `build` | — |
| `smoke` | `npm audit` (solo falla con vulnerabilidades críticas), `seed:dist` contra un MongoDB 7 temporal y prueba del servidor compilado con `NODE_ENV=production`: `/health`, `/health/ready`, `/docs/openapi.json`, `/servicios`, 404 JSON en `/api` y apagado con `SIGTERM` → código 0 | `verify` |
| `docker` | Construye la imagen (sin publicarla), revisa que no traiga `.env` y que sin variables salga con código 1 | `verify` |
| `deploy` | Solo en **push a `main`**: llama al Deploy Hook de Render (secret `RENDER_DEPLOY_HOOK`). Ver *Despliegue en Render* | `verify` |

`verify`, `smoke` y `docker` no usan secretos: Mongo es un contenedor del propio job, el `JWT_SECRET` se genera en cada ejecución con `openssl rand` y el correo va con `MAIL_DISABLED=true`. S3/R2, Google y Nominatim no se usan en CI.

**Lint y tests.** Todavía no hay linter ni pruebas automatizadas:
- `lint` se corre con `npm run lint --if-present`, así que se salta mientras no exista el script.
- `npm test` sigue siendo el placeholder de npm (`echo "Error: no test specified" && exit 1`), que siempre falla. El CI lo detecta y lo omite con un aviso (`::notice::`) en lugar de bloquear. En cuanto `test` sea un comando real, el CI lo corre y bloquea si falla.

#### Correr el pipeline en local
Los mismos comandos del job `verify`, desde `marketplaceServicios.api/` y con Node 24 (`nvm use` lee `.nvmrc`):

```bash
cd marketplaceServicios.api
npm ci
npm run typecheck
npm run lint --if-present   # hoy no hace nada
# npm test                  # omitido mientras sea el placeholder (siempre falla)
npm run build
```

Opcional, lo mismo que los jobs `smoke` y `docker` (necesitan Docker para el Mongo temporal y la imagen):

```bash
docker run -d --name mongo-ci -p 27017:27017 mongo:7

export MONGODB_URI=mongodb://127.0.0.1:27017/marketplace_ci
export JWT_SECRET=$(openssl rand -hex 32)
export MAIL_DISABLED=true
npm audit --omit=dev --audit-level=critical
npm run seed:dist
NODE_ENV=production npm start &
curl -fsS http://127.0.0.1:3000/health/ready

docker build -t marketplace-servicios-api:ci .
docker rm -f mongo-ci
```

> `npm ci` borra y reinstala `node_modules` desde `package-lock.json` (igual que el CI). Si solo quieres revisar rápido, `npm install` también sirve.

## Checklist de pruebas

**Preparación**
1. `.env` con `MONGODB_URI` y `JWT_SECRET`, y `SMTP_HOST` vacío para usar Ethereal.
2. `npm run seed`
3. `npm run dev`

Los enlaces de los correos salen en la consola como `vista previa: https://ethereal.email/message/...`.

**Verificación de correo**
- [ ] Registrarse en `/registro` con un correo nuevo → la sesión queda iniciada y aparece el banner "verifica tu correo".
- [ ] En la consola aparece `Enviado "Verifica tu correo"` con su vista previa.
- [ ] Iniciar sesión como `noverificado@seed.example.com`:
  - [ ] En el detalle de un servicio, "Solicitar servicio" pide verificar el correo.
  - [ ] `POST /api/bookings` → `403` con `code: EMAIL_NOT_VERIFIED`.
  - [ ] `POST /api/reviews` → igual.
- [ ] "Reenviar" desde el banner (o `POST /api/auth/resend-verification`) → llega el correo. Repetir antes de 60 s → `429`.
- [ ] Abrir el enlace → "Correo verificado". `GET /api/auth/me` devuelve `emailVerified: true` y el banner desaparece.
- [ ] Abrir el mismo enlace otra vez → `INVALID_TOKEN` (un solo uso).
- [ ] Pedir dos correos seguidos, con 60 s entre ellos → el primer enlace ya no sirve.

**Restablecer contraseña**
- [ ] `/olvide-password` con `cliente@seed.example.com` → mensaje genérico y llega el correo "Restablece tu contraseña".
- [ ] Con un correo que no existe → el mismo mensaje y el mismo `200`, sin correo.
- [ ] Abrir el enlace y poner una contraseña de 8 caracteres o más → éxito. Se entra con la nueva y la vieja ya no funciona.
- [ ] Reusar el enlace → `INVALID_TOKEN`.
- [ ] Al terminar, `npm run seed` devuelve la contraseña a `Seed1234!`.

**Correo de booking**
- [ ] Iniciar sesión como `proveedor@seed.example.com`. `GET /api/bookings` muestra la booking pendiente del seed.
- [ ] `PUT /api/bookings/:id` con `{ "estado": "aceptada" }` → `200`, y en la consola aparece `Enviado "Tu solicitud fue aceptada" a c***@seed.example.com`.
- [ ] `PUT` con `{ "estado": "completada" }` → el mismo cliente recibe "Servicio completado".
- [ ] Rechazar o cancelar otra booking → `200`, sin correo.
- [ ] Con `MAIL_DISABLED=true`, o con credenciales SMTP malas → la respuesta no cambia y solo aparece un warn `[mail]`.
- [ ] Con la booking completada, el cliente puede crear su reseña con `POST /api/reviews`.

**Swagger**
- [ ] `GET /docs` carga la UI y `GET /docs/openapi.json` devuelve un JSON con `openapi: 3.x`.
- [ ] En `/docs`, `POST /auth/login` con `cliente@seed.example.com` / `Seed1234!` → copiar el `token`.
- [ ] **Authorize** → pegar el token → `GET /auth/me` responde `200`. Sin token responde `401`.
- [ ] Al recargar la página, la autorización se mantiene.
- [ ] Ningún schema ni ejemplo muestra `password`, salvo los de entrada (registro, login, reset).
- [ ] Tras `npm run build && npm start`, `/docs` muestra los mismos endpoints.

**Logs**
- [ ] Cada petición imprime método, URL, status, duración y `reqId`, y la respuesta trae la cabecera `X-Request-Id`.
- [ ] Las URLs con `?token=` aparecen como `token=[REDACTED]`.

### Entrega 4: storage, archivos, servicio externo y tiempo real

**Preparación:** `.env` con las variables de S3/R2 (ver *Almacenamiento*), `npm run seed`, `npm run dev`. Token del proveedor: `POST /api/auth/login` con `proveedor@seed.example.com` / `Seed1234!`. `<sup>` es el `_id` del perfil del proveedor (`GET /api/suppliers`).

**Storage**
- [ ] Sin variables S3/R2 el servidor arranca con un warn `[storage] Almacenamiento desactivado`, y subir una foto responde `503 STORAGE_NOT_CONFIGURED`.
- [ ] Con variables, `npm run seed` muestra `Foto de ejemplo subida`; al correrlo otra vez, `Foto de ejemplo ya existe`.
- [ ] En la consola del bucket, el objeto está en `suppliers/<sup>/<uuid>.png` y el bucket no es público.

**Archivos** (Swagger → *Archivos* / *Proveedores*, o `curl -F "file=@foto.jpg"`)
- [ ] Proveedor sube un JPG/PNG/WEBP de menos de 2 MB → `201` con `url`. Al abrir la `url` se ve la imagen.
- [ ] Sin token → `401`. Con el token de otro proveedor o del cliente → `403`.
- [ ] Sin archivo o con el campo mal nombrado → `400 FILE_REQUIRED`.
- [ ] Archivo de más de 2 MB → `413 FILE_TOO_LARGE`.
- [ ] Un `.txt` renombrado a `.png` → `422 INVALID_FILE_TYPE`.
- [ ] `GET /api/suppliers/<sup>` sin token incluye `fotos[]` con URL firmada, sin `key`.
- [ ] `GET /api/files/<id>/download` en el navegador redirige (`302`) y muestra la imagen. Tras unos 60 s, esa URL firmada ya no sirve.
- [ ] `DELETE /api/files/<id>` como dueño → `204`. El objeto desaparece del bucket. Repetirlo → `404`.
- [ ] Los errores tienen la forma `{ error: { message, code, requestId } }` y nunca son un 500 genérico.

**Servicio externo (Nominatim)**
- [ ] `POST /api/suppliers/<sup>/geocode` sin body → `200` con `ubicacion` `{ lat, lng, displayName, query: "Guadalajara, Zapopan", geocodedAt }`.
- [ ] Con `{ "query": "Av. Patria 100, Zapopan" }` → `200` con otras coordenadas.
- [ ] Con `{ "query": "zzzzqqqq xxyy" }` → `422 GEOCODE_NO_RESULTS`.
- [ ] Con el token del cliente → `403`.
- [ ] Con `EXTERNAL_SERVICE_TIMEOUT_MS=1` (o `NOMINATIM_BASE_URL=http://127.0.0.1:9`) y reiniciando → `503 EXTERNAL_SERVICE_ERROR`, sin stack. El log `[geocode]` muestra `outcome`, `durationMs` y `reqId`.
- [ ] La respuesta nunca trae campos crudos de Nominatim (`osm_id`, `licence`, `boundingbox`).

**Socket.IO**
- [ ] `npm run socket:demo` muestra, en orden: `UNAUTHORIZED` sin token, `booking:created` en el proveedor, el ack `{ ok: true }` de `booking:join`, y `booking:updated` en cliente y proveedor (aceptada y luego completada).
- [ ] Los correos "Tu solicitud fue aceptada" y "Servicio completado" se siguen enviando (consola `[mail]`).
- [ ] Los payloads solo traen `bookingId`, `status`, `previousStatus`, `serviceId` y `at`, sin nombres, correos ni tokens.
- [ ] Con Postman (*Probar sockets sin frontend → Opción 2*), un usuario ajeno a la booking no recibe sus eventos y su `booking:join` responde `NOT_FOUND`.

**Swagger y código**
- [ ] En `/docs` aparecen `POST /suppliers/{id}/photos` (multipart, `format: binary`, con 400/401/403/404/413/422), `GET /files/{id}/download`, `DELETE /files/{id}` y `POST /suppliers/{id}/geocode` (con 502/503 `EXTERNAL_SERVICE_ERROR`), y el schema `File` por `$ref`.
- [ ] `grep -rn "console\." marketplaceServicios.api/src` no devuelve nada.
- [ ] `.env.example` no tiene secretos.

### Interfaz web por rol

**Visitante**
- [ ] `/servicios`: buscar `fuga`, filtrar por *Electricidad*, ordenar por *Mejor calificados*. Las tarjetas muestran su promedio (p. ej. *Reparación de fugas de agua* ★★★★★ 5 (1)) y *Reparación de lavadoras* aparece como "No disponible".
- [ ] Detalle de un servicio: reseñas, datos y fotos del proveedor, y enlace a su perfil.
- [ ] `/proveedores` → perfil: servicios, zonas, mapa (si está ubicado) y reseñas.
- [ ] `/panel`, `/admin` y `/servicios/nuevo` redirigen al login.

**Proveedor** (`proveedor@seed.example.com`)
- [ ] *Mi panel* muestra el resumen, los servicios, las fotos, la ubicación y las últimas reseñas.
- [ ] **+ Publicar servicio** → crear → aparece en el catálogo. Editar el precio → cambia. *Desactivar* → desaparece del catálogo, pero sigue en el panel. *Eliminar* → 404.
- [ ] Editar el perfil (zonas, disponible). Desmarcar *disponible* → aparece el badge "No disponible" en el catálogo.
- [ ] Subir una foto (con S3/R2) → aparece en el panel, en el perfil y en el detalle. Un `.txt` renombrado a `.png` → aviso de tipo inválido.
- [ ] *Ubicar en el mapa* con "Zapopan" → aparece el mapa.
- [ ] *Solicitudes recibidas*: **Aceptar** → **Marcar completada**. Con la página abierta, una solicitud nueva muestra el aviso en vivo.

**Cliente** (`cliente@seed.example.com`)
- [ ] `/servicios/nuevo` → 403.
- [ ] Solicitar un servicio → *Mis solicitudes* → *Editar detalles* (solo pendiente) → *Cancelar solicitud*.
- [ ] En una solicitud completada: elegir estrellas, escribir un comentario → **Publicar reseña**. El promedio del servicio cambia. Editar y eliminar la reseña.
- [ ] `noverificado@seed.example.com` no puede solicitar ni calificar.

**Admin** (`estebangmzv@gmail.com`)
- [ ] `/admin` muestra los conteos, los usuarios, los proveedores, todos los servicios y las reseñas.
- [ ] Cambiar el rol de un usuario de prueba a *proveedor* → aparece en `/proveedores/nuevo` para crearle un perfil.
- [ ] No puede cambiar su propio rol ni eliminarse desde `/admin`.
- [ ] Editar o eliminar cualquier servicio o reseña.

**Mi cuenta**
- [ ] Editar el teléfono (10 dígitos) y la foto (URL `https://…`). Un teléfono inválido → error en el campo.
- [ ] *Eliminar cuenta* sin escribir `ELIMINAR` → no hace nada.

**Producción, Docker y CI**
- [ ] `npm run typecheck` y `npm run build` terminan sin errores.
- [ ] `GET /health` → `200 { status: "ok" }`; `GET /health/ready` → `200 { status: "ready", db: "up" }`. Ninguno aparece en el log de peticiones.
- [ ] Sin `JWT_SECRET` o sin `MONGODB_URI` → el proceso sale con código 1 y el log `fatal` dice cuál falta.
- [ ] Con `MONGODB_URI` inalcanzable → log `fatal` y salida con código 1.
- [ ] `Ctrl+C` con `npm start` → log `Señal recibida; cerrando el servidor` y el proceso termina.
- [ ] Con `NODE_ENV=production`, la cookie `token` del login trae `Secure; SameSite=None` y la respuesta no trae `X-Powered-By`.
- [ ] Con `CORS_ORIGINS=https://front.example.com`: un preflight desde ese origen devuelve `Access-Control-Allow-Origin: https://front.example.com` y `Access-Control-Allow-Credentials: true`; desde otro origen no trae esas cabeceras.
- [ ] `POST /api/auth/login` con `Origin: https://evil.example` → `403 ORIGIN_NOT_ALLOWED`. Sin `Origin` (curl) → funciona igual.
- [ ] Socket.IO con `Origin` no permitido → `connect_error`; desde un origen de `CORS_ORIGINS` o sin `Origin` → conecta.
- [ ] Con `API_PUBLIC_URL` definida, `/docs/openapi.json` incluye ese server; en producción no aparece `localhost`.
- [ ] Con `FRONTEND_URL` definida, `GET /api/auth/google` (con Google activo) termina redirigiendo a `<FRONTEND_URL>/servicios`, y los correos enlazan a `<FRONTEND_URL>/…`.
- [ ] En desarrollo la cookie sigue `SameSite=Lax` y login/registro desde `/login` funcionan como antes.
- [ ] `docker build` termina; `docker run --env-file .env -p 3000:3000 …` arranca y `docker ps` muestra el contenedor `healthy`.
- [ ] El workflow **CI** pasa en GitHub (pestaña *Actions*), jobs `verify`, `smoke` y `docker`.
- [ ] Los comandos de *Correr el pipeline en local* terminan sin errores.
- [ ] En un PR o un push a otra rama, el job `deploy` aparece como *skipped*. En un push a `main`, corre después de `verify` y el log muestra `HTTP 200` y el id del deploy, sin la URL del hook.
- [ ] En Render, Auto-Deploy está en *Off*, Health Check Path es `/health/ready` y el deploy disparado por el pipeline termina en *Live*.
- [ ] `git grep -n "api.render.com/deploy"` no encuentra ninguna URL real.
- [ ] `git ls-files | grep "\.env$"` no devuelve nada, y ni `ci.yml` ni el `Dockerfile` tienen valores reales.

## Autores
#### Esteban Gomez Valerio