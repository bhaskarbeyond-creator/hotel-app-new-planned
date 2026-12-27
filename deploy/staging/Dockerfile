# AtithiOps V14.46 — Hardened Multi-Stage Staging Dockerfile (OVHcloud India 2vCPU / 4GB)
# Zero edits to frozen backend files. Builds frontend dist/ + server dist-server/.
# Before production/staging deploy, pin base images by SHA-256 digest, e.g.:
#   FROM node:22-alpine@sha256:<PIN_CURRENT_VERIFIED_DIGEST>

FROM node:22-alpine AS builder
WORKDIR /app

# Strict lockfile install (never use bun.lock)
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# Build frontend SPA (dist/) and bundle server entry (dist-server/index.js)
# Uses external node packages so native/runtime dependencies resolve from node_modules
RUN npm run build \
  && npx esbuild server/index.ts \
    --bundle \
    --platform=node \
    --format=esm \
    --packages=external \
    --outfile=dist-server/index.js

# Verify no server-only packages leaked into frontend dist/
RUN ! grep -rnE "(pg-pool|pg-protocol|@cantoo/pdf-lib|libphonenumber-js|pino-http|node_modules/pino)" dist/ dist/assets/*.js

# ── Runtime Stage (minimal non-root) ─────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=4000

# Install production runtime dependencies only
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy server bundle and migrations (migrations applied explicitly by deploy job, not on boot)
COPY --from=builder --chown=node:node /app/dist-server ./dist-server
COPY --from=builder --chown=node:node /app/db ./db

# Run strictly as unprivileged node user (UID 1000)
USER node

EXPOSE 4000

# Health check against 127.0.0.1:4000/api/health (zero secrets exposed)
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Graceful SIGTERM forwarding directly to node process
STOPSIGNAL SIGTERM
CMD ["node", "dist-server/index.js"]
