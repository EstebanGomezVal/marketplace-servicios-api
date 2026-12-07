# Despliegue a producción

Guía paso a paso para publicar `marketplaceServicios.api` en Render, con MongoDB Atlas, S3/R2, Google OAuth y SMTP.
El detalle técnico (qué hace cada variable, cómo funciona el pipeline) está en el [README](../README.md): *Producción*, *Variables que cambian en producción*, *Despliegue en Render* y *CI*.

> **Regla de oro:** ningún valor real (URI, contraseñas, claves, Deploy Hook) se escribe en el repo, en issues, en PRs ni en capturas de pantalla. Los marcadores `<…>` de esta guía se reemplazan **solo** en el panel de cada servicio.

Marcadores usados:

| Marcador | Ejemplo de forma |
|---|---|
| `<api>` | `https://<servicio>.onrender.com` (URL pública de la API en Render) |
| `<front>` | `https://<tu-frontend>` (cliente en otro dominio, si existe) |
| `<sup>` | `_id` del perfil del proveedor (`GET /api/suppliers`) |

---

## 1. MongoDB Atlas: base de producción

1. Usa un **cluster distinto** al de desarrollo o, como mínimo, una **base distinta** en el mismo cluster (p. ej. `marketplace_prod`). Nunca la misma base que usas en local.
2. *Database Access → Add New Database User*:
   - Autenticación por contraseña, con una contraseña larga y generada (*Autogenerate Secure Password*).
   - *Database User Privileges → Specific Privileges → `readWrite`* sobre **esa base** (`marketplace_prod`), sin permisos sobre las demás ni de administración. Este usuario es solo para la app.
3. *Network Access*: agrega los rangos de IP de salida que Render muestra para tu servicio (*Render → servicio → Connect → Outbound*). Si no puedes acotarlos, usa `0.0.0.0/0`; por eso es tan importante el paso 2 (usuario limitado y contraseña fuerte).
4. *Connect → Drivers* → copia la cadena e incluye el nombre de la base:
   `mongodb+srv://<usuario>:<password>@<cluster>/marketplace_prod?retryWrites=true&w=majority`
   Este valor va **solo** en Render (`MONGODB_URI`), paso 2.

## 2. Render: Web Service

1. *New → Web Service* → conecta el repo de GitHub.
2. Configuración:

   | Campo | Valor |
   |---|---|
   | Branch | `main` |
   | Root Directory | `marketplaceServicios.api` |
   | Runtime | Node (toma Node 24 de `.nvmrc`) |
   | Build Command | `npm ci --include=dev && npm run build` (`--include=dev` hace falta porque defines `NODE_ENV=production`; sin él no se instala TypeScript) |
   | Start Command | `npm start` |
   | Health Check Path | `/health/ready` |
   | Auto-Deploy | **Off**: despliega el pipeline (job `deploy` de `.github/workflows/ci.yml`) |

3. *Environment → Add Environment Variable*. Nombres (los valores salen de los pasos 3–7):

   **Obligatorias**
   - `NODE_ENV` = `production`
   - `MONGODB_URI`
   - `JWT_SECRET`
   - `API_PUBLIC_URL` = `<api>`
   - `APP_URL` = `<api>` (las vistas Handlebars viven en el mismo servidor)
   - `TRUST_PROXY` = `1`

   **Según lo que uses**
   - Cliente en otro dominio: `FRONTEND_URL`, `CORS_ORIGINS`
   - Google: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` (o vacía para derivarla de `API_PUBLIC_URL`)
   - Correo: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `MAIL_FROM`
   - Archivos: `AWS_REGION`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_ENDPOINT` (solo R2), `S3_FORCE_PATH_STYLE`
   - Geocodificación: `NOMINATIM_USER_AGENT` (con un contacto real), `NOMINATIM_BASE_URL`, `EXTERNAL_SERVICE_TIMEOUT_MS`

   **Opcionales (tienen buen valor por defecto)**
   - `LOG_LEVEL`, `MAX_FILE_SIZE_BYTES`, `VERIFY_EMAIL_TTL_HOURS`, `RESET_PASSWORD_TTL_MINUTES`, `COOKIE_SAMESITE`, `COOKIE_SECURE`

   **No definir en Render**
   - `PORT` (Render pone el suyo), `MAIL_DISABLED`, `SEED_ALLOW_PRODUCTION`, `SOCKET_DEMO_URL`, `JWT_EXPIRES_IN` (el código no la lee).

4. *Settings → Deploy Hook* → copia la URL y guárdala como secret `RENDER_DEPLOY_HOOK` en GitHub (*Settings → Secrets and variables → Actions*). Es una credencial: no la pegues en ningún otro lado.
5. Primer deploy: *Manual Deploy → Deploy latest commit*. A partir de ahí, cada push a `main` que pase el CI despliega solo.

## 3. Secretos nuevos para producción

Ninguno se reutiliza de desarrollo. Si un valor de local se filtra (un `.env` compartido, una captura), producción no queda expuesta.

| Secreto | Cómo generarlo | Dónde va |
|---|---|---|
| `JWT_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` | Render |
| `MONGODB_URI` | Usuario nuevo de Atlas (paso 1) | Render |
| `GOOGLE_CLIENT_SECRET` (y su `GOOGLE_CLIENT_ID`) | Cliente OAuth de producción, o al menos un *client secret* nuevo (paso 4) | Render |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Usuario IAM o token R2 nuevo, solo para el bucket de producción (paso 5) | Render |
| `SMTP_USER` / `SMTP_PASS` | Cuenta o *app password* propia de producción (paso 6) | Render |
| `RENDER_DEPLOY_HOOK` | Render → *Deploy Hook* | GitHub Actions secret |

Cambiar `JWT_SECRET` invalida todas las sesiones abiertas (es lo esperado si se filtró). Para rotar cualquier secreto: generar el nuevo → actualizarlo en Render (redespliega solo) → revocar el viejo en su proveedor.

## 4. Google Cloud Console: callback de producción

1. *APIs & Services → Credentials →* tu cliente OAuth *Web application* (o uno nuevo para producción).
2. *Authorized redirect URIs* → agrega `<api>/api/auth/google/callback`. Debe coincidir **exactamente**: `https`, sin `/` final.
3. *Authorized JavaScript origins*: no hace falta (el flujo es por redirect del servidor).
4. *OAuth consent screen*: con la app en modo *Testing*, solo los *Test users* que agregues pueden entrar. Agrega las cuentas de quien vaya a probar o revisar la entrega.
5. En Render: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_CALLBACK_URL` = `<api>/api/auth/google/callback`, o vacía para derivarla de `API_PUBLIC_URL`. Si queda con `localhost`, el log de arranque avisa.

## 5. Bucket de producción y credenciales mínimas

Usa un **bucket separado** (p. ej. `<proyecto>-prod`). La app escribe siempre en `suppliers/<sup>/<uuid>.<ext>` y no tiene variable de prefijo: si compartieras el bucket con desarrollo, los dos ambientes mezclarían objetos y la credencial no podría limitarse a uno solo. Agregar un prefijo configurable sería un cambio de código, fuera de esta entrega.

**Amazon S3**
1. *Create bucket* con **Block all public access** activado.
2. IAM → usuario nuevo solo para producción, con esta política (cambia `<bucket-prod>`):
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
       "Resource": "arn:aws:s3:::<bucket-prod>/*"
     }]
   }
   ```
   No necesita `ListBucket` ni permisos sobre otros buckets.
3. *Create access key* → `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` en Render, con `AWS_REGION` y `S3_BUCKET`.

**Cloudflare R2**
1. Bucket nuevo (privado por defecto; no actives el acceso público).
2. *Manage API tokens → Create API token*: **Object Read & Write**, limitado a **ese** bucket.
3. En Render: `S3_ENDPOINT` = `https://<account_id>.r2.cloudflarestorage.com`, `AWS_REGION` = `auto` (o vacía), `S3_BUCKET`, las dos claves y `S3_FORCE_PATH_STYLE` = `false`.

## 6. Correo de producción

1. SMTP real (Gmail con *app password*, SendGrid, Mailgun, Resend…). Con `NODE_ENV=production` y sin `SMTP_HOST`, **no se envía nada** (no hay Ethereal).
2. `MAIL_FROM` con una dirección que el proveedor SMTP permita enviar (dominio verificado o la misma cuenta).
3. Base de los enlaces de los correos (verificar correo, restablecer contraseña, mis solicitudes):
   - Sin cliente aparte: `APP_URL` = `<api>`. Los enlaces abren las vistas Handlebars del servidor.
   - Con cliente aparte: `FRONTEND_URL` = `<front>`. El cliente debe tener las rutas `/verificar-email`, `/restablecer-password`, `/mis-solicitudes`, `/servicios` y `/login`, y llamar a `POST /api/auth/verify-email` / `POST /api/auth/reset-password` con el `token` de la query.
4. Si faltan `API_PUBLIC_URL` o `APP_URL`/`FRONTEND_URL`, el log de arranque muestra `Producción sin URL pública…`. Corrígelo antes de probar.

## 7. CORS_ORIGINS

- Sin cliente en otro dominio: déjala **vacía**. Las vistas y Swagger son del mismo origen y no la necesitan.
- Con cliente: `CORS_ORIGINS` = `<front>` (varios separados por comas, p. ej. el dominio de la demo y el de Vercel/Netlify). Solo *scheme + host + puerto*: sin ruta ni `/` final. `*` se ignora.
- Con eso, el cliente usa `fetch(..., { credentials: 'include' })` (o `withCredentials: true` en axios y Socket.IO). La cookie sale con `SameSite=None; Secure`, así que el cliente también tiene que estar en **HTTPS**.
- Un POST/PUT/PATCH/DELETE desde un origen que no esté en la lista responde `403 ORIGIN_NOT_ALLOWED`.

## 8. Seed contra producción (solo para la demo)

El seed llena la app con 8 proveedores, 7 clientes, servicios, solicitudes y reseñas de demo. Todas esas cuentas `@seed.example.com` usan la contraseña **pública** `Seed1234!`, pero ninguna es admin: el admin es tu cuenta real (`SEED_ADMIN_EMAIL`, por defecto `estebangmzv@gmail.com`), que conserva su contraseña (ver README → *Usuarios de prueba*). Córrelo solo si la entrega lo necesita.

1. En local, crea `marketplaceServicios.api/.env.production`. Lo ignoran `.gitignore` y `.dockerignore`: **nunca** lo subas. Lleva solo lo que el seed necesita, con los valores de **producción**:
   ```dotenv
   NODE_ENV=production
   SEED_ALLOW_PRODUCTION=true
   MONGODB_URI=<uri de producción>
   MAIL_DISABLED=true
   # Opcional, para subir la foto de ejemplo al bucket de PRODUCCIÓN:
   # AWS_REGION= / S3_BUCKET= / AWS_ACCESS_KEY_ID= / AWS_SECRET_ACCESS_KEY= / S3_ENDPOINT=
   ```
2. Córrelo desde `dist/`. Ahí no hay `.env`, así que no se cuela ningún valor de desarrollo (p. ej. el bucket local):
   ```bash
   cd marketplaceServicios.api
   npm run build
   cd dist
   node --env-file=../.env.production scripts/seed.js
   cd ..
   ```
   Debe terminar con `Conectado a MongoDB` y sin errores. Si configuraste S3/R2, también muestra `Foto de ejemplo subida`.
3. Usuarios disponibles: tu cuenta como admin, y `cliente@`, `proveedor@`, `noverificado@seed.example.com` y el resto de cuentas de demo con `Seed1234!`.
4. Al terminar la revisión: borra `.env.production` y si no quieres que la demo quede pública, elimina los usuarios `@seed.example.com` en Atlas (*Browse Collections*, colección de usuarios). Ninguna de esas cuentas es admin, así que su contraseña pública solo permite actuar como cliente o proveedor de demo.

## 9. Pruebas en producción

Con el deploy en *Live* (el cuadro es para copiar y marcar):

```bash
API=<api>
```

- [ ] **Health:** `curl -fsS $API/health` → `{"status":"ok",…}` y `curl -fsS $API/health/ready` → `{"status":"ready","db":"up",…}`.
- [ ] **Swagger:** abrir `$API/docs`. En *Servers* aparece `<api>/api` y **no** `localhost`; *Try it out* funciona.
- [ ] **Login:**
  ```bash
  curl -s -i -X POST $API/api/auth/login -H "Content-Type: application/json" \
    -d '{"correo":"cliente@seed.example.com","password":"Seed1234!"}' | grep -i "set-cookie"
  ```
  La cookie trae `HttpOnly; Secure; SameSite=None`. Desde el navegador, `$API/login` inicia sesión y lleva a `/servicios`.
- [ ] **Google:** `$API/login` → *Entrar con Google* → vuelve a `/servicios` (o a `<front>/servicios`) con sesión.
- [ ] **Archivo** (con token del proveedor):
  ```bash
  TOKEN=$(curl -s -X POST $API/api/auth/login -H "Content-Type: application/json" \
    -d '{"correo":"proveedor@seed.example.com","password":"Seed1234!"}' | node -pe "JSON.parse(require('fs').readFileSync(0)).token")
  curl -s -X POST $API/api/suppliers/<sup>/photos -H "Authorization: Bearer $TOKEN" -F "file=@seed/assets/trabajo-ejemplo.png"
  ```
  Responde `201` con `url`. `GET $API/api/files/<id>/download` redirige y muestra la imagen. El objeto aparece en el bucket de **producción**.
- [ ] **Socket.IO:** desde `marketplaceServicios.api/`, `SOCKET_DEMO_URL=$API npm run socket:demo` muestra `UNAUTHORIZED` sin token, `booking:created`, el ack de `booking:join` y `booking:updated`. Va por `wss://`. Ojo: crea y completa una booking real en la base de producción.
- [ ] **Forgot-password:** las cuentas `@seed.example.com` no reciben correo. Regístrate en `$API/registro` con un correo **real** tuyo, pide `$API/olvide-password` y abre el correo. El enlace empieza con `<api>/restablecer-password?token=…` (o `<front>/…`), **nunca** con `http://localhost`. Lo mismo para el correo de verificación.
- [ ] **CORS** (si hay cliente):
  ```bash
  curl -s -o /dev/null -D - -X OPTIONS $API/api/auth/login -H "Origin: <front>" -H "Access-Control-Request-Method: POST" | grep -i access-control-allow
  ```
  Devuelve `<front>` y `Access-Control-Allow-Credentials: true`. Con `Origin: https://otro.example` no aparecen esas cabeceras.
- [ ] **Logs de Render:** al arrancar no hay `fatal` ni el warn `Producción sin URL pública`, y el callback de Google que se muestra es `https`.

## 10. GitHub: proteger `main`

1. Asegúrate de que el workflow **CI** ya corrió al menos una vez (en un PR o un push). Si no, sus checks no aparecen para elegirlos.
2. *Settings → Branches → Add branch protection rule* (o *Rules → Rulesets → New branch ruleset*), con *Branch name pattern* `main`:
   - [x] **Require a pull request before merging** (opcional: *Require approvals* = 1 si son dos personas).
   - [x] **Require status checks to pass before merging** → busca y marca:
     - `Verify (typecheck, lint, test, build)` (obligatorio)
     - `Smoke test (seed + servidor compilado)` y `Imagen Docker (build, sin push)` (recomendados)
     - **No** marques `Deploy a Render`: en un PR siempre sale *skipped*.
   - [x] **Require branches to be up to date before merging**.
   - [x] **Do not allow bypassing the above settings** (si quieres que aplique también a los admins).
   - [ ] Deja desactivados *Allow force pushes* y *Allow deletions*.
3. Desde ahora se integra así: rama → PR a `main` → CI en verde → merge → push a `main` → `deploy`.

## 11. Tag `entrega-final`

Sobre el commit que está **desplegado** (no necesariamente el último local):

1. Identifica el commit:
   - Render → servicio → *Events*: el deploy *Live* muestra el commit. O GitHub → *Actions* → run del push a `main` → resumen del job `deploy` (`Commit abc1234`).
2. Crea y sube el tag anotado:
   ```bash
   git fetch origin
   git tag -a entrega-final <sha> -m "Entrega final: versión desplegada en Render"
   git push origin entrega-final
   ```
3. Comprueba: `git show entrega-final --stat` y, en GitHub, *Code → Tags*. Opcional: *Releases → Draft a new release* desde ese tag, con la URL `<api>` y el enlace a `/docs`.
4. Si hay que corregirlo (solo si nadie lo descargó aún): `git tag -d entrega-final && git push origin :refs/tags/entrega-final` y repite el paso 2.
