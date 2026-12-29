FROM node:24.24.0-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node src ./src
ENV NODE_ENV=production EVOAI_GATEWAY_ENABLED=false EVOAI_GATEWAY_PORT=8787
USER node
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=2 CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.EVOAI_GATEWAY_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node","src/server.mjs"]
