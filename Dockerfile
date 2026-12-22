FROM node:22.16.0-bookworm-slim AS build
WORKDIR /app

COPY . .
RUN npm ci \
    && npm run build \
    && npm prune --omit=dev

FROM node:22.16.0-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    GHALAM_OFFLINE_DB_PATH=/var/lib/ghalam/offline.sqlite

WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
RUN mkdir -p /var/lib/ghalam && chown -R node:node /var/lib/ghalam

USER node
EXPOSE 3000
CMD ["node", "dist/apps/api/src/server.js"]
