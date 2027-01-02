FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci
COPY src ./src
RUN npx tsc -p tsconfig.build.json

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production LAPSE_HOST=0.0.0.0 LAPSE_DATABASE=/data/lapse.db
COPY package.json ./
COPY public ./public
COPY --from=build /app/dist ./dist
# Default config reads everything from the environment (see docs/deploy). Mount your own
# file over /app/lapse.config.json to replace it.
COPY deploy/lapse.config.json ./lapse.config.json
COPY --chmod=755 deploy/entrypoint.sh /usr/local/bin/lapse-entrypoint
RUN mkdir -p /data && chown node:node /data
# Starts as root only to fix the ownership of a mounted volume; lapse itself runs as node.
VOLUME /data
EXPOSE 8787
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:'+(process.env.LAPSE_PORT||process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["lapse-entrypoint"]
CMD ["node", "dist/bin.js", "serve", "-c", "/app/lapse.config.json"]
