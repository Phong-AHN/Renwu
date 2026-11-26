# Renwu — one image for both Railway services:
#   web    (default)            → migrations + demo seed (empty DB only) + API/realtime + built SPA
#   worker (SERVICE_ROLE=worker) → BullMQ consumer for scheduled jobs
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package.json package-lock.json ./
COPY server/package.json server/package.json
COPY client/package.json client/package.json
COPY server/prisma server/prisma
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build && chmod +x scripts/start.sh

ENV NODE_ENV=production PRISMA_HIDE_UPDATE_MESSAGE=true
EXPOSE 4000
CMD ["/app/scripts/start.sh"]
