# syntax=docker/dockerfile:1

# Imagen de producción de marketplaceServicios.api
# Construir (desde esta carpeta):  docker build -t marketplace-servicios-api .
# Ejecutar:                        docker run --env-file .env -p 3000:3000 marketplace-servicios-api
# Las variables se inyectan en tiempo de ejecución: la imagen NO contiene .env ni secretos.

# Debian slim (glibc): bcrypt es un módulo nativo y trae binarios precompilados para glibc
ARG NODE_VERSION=24

############################
# 1) Build: compila TypeScript
############################
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

############################
# 2) Dependencias de producción
############################
FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

############################
# 3) Runtime
############################
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
# Vistas Handlebars (dist/../views) y la imagen que usa el seed (dist/scripts/../../seed)
COPY --chown=node:node views ./views
COPY --chown=node:node seed ./seed

# Usuario sin privilegios (viene en la imagen oficial de Node)
USER node

EXPOSE 3000

# /health/ready responde 200 solo con MongoDB conectado
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# node directo (no npm start) para que SIGTERM llegue al proceso y haga el apagado ordenado
CMD ["node", "dist/index.js"]
