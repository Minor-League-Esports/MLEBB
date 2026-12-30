# --- Build: compile TypeScript ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc

# --- Runtime: production dependencies and compiled code only ---
FROM node:22-alpine
LABEL org.opencontainers.image.source="https://github.com/Minor-League-Esports/MLEBB"
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Public CA certificate for the Digital Ocean Postgres cluster (not a secret).
COPY ca-certificate.crt ./
# Secrets are never baked into the image: .env is passed in by docker compose, and
# google-auth.json (if used) is mounted at /app/google-auth.json.
USER node
CMD ["node", "dist/index.js"]
