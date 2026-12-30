FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS browser-build
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/app.mjs web/first-party-login.mjs ./
RUN npm run build
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node src ./src
COPY --chown=node:node web/index.html web/style.css web/login-assets.mjs web/bff-index.html web/bff-style.css web/bff-app.mjs web/bff-assets.mjs ./web/
COPY --from=browser-build --chown=node:node /web/dist/app.js ./web/dist/app.js
ENV NODE_ENV=production EVOAI_GATEWAY_ENABLED=false EVOAI_GATEWAY_PORT=8787 EVOAI_BFF_ENABLED=false EVOAI_SYNC_ENABLED=false EVOAI_TELEGRAM_ENABLED=false EVOAI_TELEGRAM_APPROVED=false EVOAI_PRIVACY_SYNC_ENABLED=false EVOAI_PRIVACY_EXPORT_ENABLED=false EVOAI_WALLET_READS_ENABLED=false
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=2 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.EVOAI_GATEWAY_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","src/server.mjs"]
