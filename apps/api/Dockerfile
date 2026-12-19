# syntax=docker/dockerfile:1
# ViraChap API : image de production (Fly.io).
# Contexte de build = RACINE du dépôt (monorepo npm workspaces, un seul package-lock.json) :
#   fly deploy --config apps/api/fly.toml            (depuis la racine)
#   docker build -f apps/api/Dockerfile -t virachap-api .
# Aucun secret dans l'image : tout passe par `fly secrets set`.

ARG NODE_VERSION=22

# ---------- 1. Dépendances complètes (compilation) ----------
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root=false --no-audit --no-fund

# ---------- 2. Compilation TypeScript ----------
FROM deps AS build
WORKDIR /app
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/src apps/api/src
RUN npm run build --workspace apps/api

# ---------- 3. Dépendances de production seulement ----------
FROM node:${NODE_VERSION}-alpine AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace apps/api --include-workspace-root=false --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# ---------- 4. Image finale ----------
FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    # MoneyFusion n'accepte que des IP déclarées : sortir en IPv4 (IP fixe de `fly ips allocate-egress`).
    NODE_OPTIONS=--dns-result-order=ipv4first
WORKDIR /app
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node apps/api/package.json apps/api/
COPY --from=build --chown=node:node /app/apps/api/dist apps/api/dist
# Migrations SQL (0000 → dernière), appliquées par dist/migrate.js (release_command) puis vérifiées au démarrage.
COPY --chown=node:node apps/api/drizzle apps/api/drizzle
WORKDIR /app/apps/api
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
