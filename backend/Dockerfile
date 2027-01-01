# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim AS runner
WORKDIR /app

# Lightweight active build (ENABLE_DOCTOR_PORTAL=false) skips headless Chromium libraries;
# when ENABLE_DOCTOR_PORTAL=true, retain the Chromium OS shared libs below and run with docker --init.
ARG ENABLE_DOCTOR_PORTAL=false

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && if [ "$ENABLE_DOCTOR_PORTAL" = "true" ]; then \
      apt-get install -y --no-install-recommends \
        fonts-noto-core \
        libasound2 \
        libatk-bridge2.0-0 \
        libatk1.0-0 \
        libc6 \
        libcairo2 \
        libcups2 \
        libdbus-1-3 \
        libdrm2 \
        libexpat1 \
        libfontconfig1 \
        libgbm1 \
        libglib2.0-0 \
        libnspr4 \
        libnss3 \
        libpango-1.0-0 \
        libstdc++6 \
        libx11-6 \
        libx11-xcb1 \
        libxcb1 \
        libxcomposite1 \
        libxdamage1 \
        libxext6 \
        libxfixes3 \
        libxkbcommon0 \
        libxrandr2 \
        libxshmfence1; \
    fi \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=5001

RUN groupadd -r appuser && useradd -r -g appuser -m -d /home/appuser appuser

COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY src ./src

# Pre-create encrypted vault directory with non-root ownership
RUN mkdir -p /app/.encrypted_storage && chown -R appuser:appuser /app

USER appuser
EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:5001/health/ready || exit 1

CMD ["node", "src/server.js"]
