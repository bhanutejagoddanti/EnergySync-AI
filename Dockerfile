# EnergiSync — ALL servers in ONE container behind ONE port (nginx reverse proxy on 8080):
#   /  → website   ·   /api/ → backend (5000, internal)   ·   /nodered/ → Node-RED (1880, internal)
# Database: MongoDB Atlas via MONGO_URI (backend/.env). Processes are supervised by supervisord.

# ── 1. Frontend build ───────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS web
WORKDIR /web
COPY MobileApp/package*.json ./
RUN npm ci --no-audit --no-fund
COPY MobileApp/ ./
ENV VITE_BACKEND_URL=""
RUN npm run build

# ── 2. Backend dependencies ───────────────────────────────────────────────
FROM node:20-bookworm-slim AS api
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ── 3. Node-RED ───────────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS nodered
WORKDIR /opt/node-red
RUN npm init -y >/dev/null && npm install --omit=dev --no-audit --no-fund node-red@4.1

# ── 4. Runtime: Node.js + nginx + supervisor ──────────────────────────────
FROM node:20-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends nginx supervisor curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* /etc/nginx/sites-enabled/default

COPY --from=api /app/backend/node_modules /app/backend/node_modules
COPY backend/ /app/backend/
COPY --from=web /web/dist /usr/share/nginx/html
COPY --from=nodered /opt/node-red /opt/node-red
COPY nodered/docker/flows.json /opt/energisync/flows.json
COPY docker/nginx.conf /etc/nginx/conf.d/energisync.conf
COPY docker/supervisord.conf /etc/supervisor/supervisord.conf
COPY docker/entrypoint.sh /usr/local/bin/energisync-entrypoint

ENV TZ=Asia/Kolkata \
    NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s \
  CMD curl -fs http://127.0.0.1:5000/api/health >/dev/null && curl -fs http://127.0.0.1:8080/ >/dev/null && curl -fs http://127.0.0.1:8080/nodered/ >/dev/null && curl -fs http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/energisync-entrypoint"]
