# syntax=docker/dockerfile:1

# --- Stage 1: Build Angular client ---
FROM node:22-slim AS client-builder
WORKDIR /app/client

COPY client/package.json client/package-lock.json ./
RUN npm ci --include=dev

COPY client/ ./
RUN npm run build

# --- Stage 2: Install production server dependencies ---
FROM node:22-slim AS server-builder
WORKDIR /app/server

COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

# --- Stage 3: Minimal production runtime (Cloud Run) ---
FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY --from=server-builder /app/server/node_modules ./server/node_modules
COPY server/package.json ./server/package.json
COPY server/src ./server/src
COPY --from=client-builder /app/client/dist/client/browser ./client/dist/client/browser

RUN mkdir -p /app/server/uploads

EXPOSE 8080

CMD ["node", "server/src/app.js"]
