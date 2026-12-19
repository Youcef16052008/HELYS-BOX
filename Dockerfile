# Stage 1: Build frontend Vite + install dependencies from single lockfile (bun.lock)
FROM node:22-bookworm-slim AS builder

COPY --from=oven/bun:1 /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
COPY package.json bun.lock ./
COPY diyafa/package.json ./diyafa/package.json
RUN bun install --frozen-lockfile --ignore-scripts

COPY . .
RUN mkdir -p /app/ocr-tessdata \
    && bun run build \
    && rm -rf node_modules \
    && bun install --frozen-lockfile --production --ignore-scripts

# Stage 2: Minimal production runtime (non-root)
FROM node:22-bookworm-slim AS runner

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HELYS_DEPLOY_MODE=local-box \
    HELYS_DB_PATH=/app/data/helys-core-v2.sqlite \
    HELYS_BACKUP_DIR=/app/backups

RUN groupadd -r helys && useradd -r -g helys -d /app -s /sbin/nologin helys \
    && mkdir -p /app/data /app/backups /app/ocr-tessdata \
    && chown -R helys:helys /app

COPY --from=builder --chown=helys:helys /app/node_modules ./node_modules
COPY --from=builder --chown=helys:helys /app/package.json ./package.json
COPY --from=builder --chown=helys:helys /app/server.ts ./server.ts
COPY --from=builder --chown=helys:helys /app/core ./core
COPY --from=builder --chown=helys:helys /app/infra ./infra
COPY --from=builder --chown=helys:helys /app/scripts ./scripts
COPY --from=builder --chown=helys:helys /app/ocr-tessdata ./ocr-tessdata
COPY --from=builder --chown=helys:helys /app/diyafa/dist ./diyafa/dist

USER helys
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--no-warnings", "server.ts"]
