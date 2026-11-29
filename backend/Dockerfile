# Syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:24.22.3-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5

# ── Stage 1: Build ──────────────────────────────────────────────
FROM ${NODE_IMAGE} AS builder

WORKDIR /app

# Install ALL dependencies (dev included, needed for nest CLI + prisma generate)
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci

# Copy source and build
COPY . .
RUN npx prisma generate
RUN npx nest build

# ── Stage 2: Production ────────────────────────────────────────
FROM ${NODE_IMAGE} AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Install postgresql-client for pg_dump (required by weekly backup cron)
RUN apk upgrade --no-cache && apk add --no-cache postgresql17-client

# Copy package files and install production deps only.
# NODE_ENV=production is already set above — postinstall checks this and
# skips `prisma generate` automatically (Prisma client is already built
# in Stage 1 and copied below; prisma CLI is a devDependency anyway).
COPY package*.json ./
# Package installation stays in the build; the HTTP runtime does not need npm.
# Prisma maintenance remains available as: node node_modules/prisma/build/index.js
RUN npm ci --omit=dev \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
 && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# Copy Prisma schema + generated client from builder
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
# Copy prisma CLI so we can run migrate deploy at startup
COPY --from=builder /app/node_modules/prisma ./node_modules/prisma

# Copy compiled NestJS app
COPY --from=builder /app/dist ./dist

# Static assets bundled with the app (letterhead PDF template, etc.)
COPY --from=builder /app/assets ./assets

# One-off maintenance scripts. Shipped so they can be run against production
# from `flyctl ssh console`, where DATABASE_URL and SUPABASE_SERVICE_KEY already
# exist, rather than needing those secrets copied onto someone's laptop.
COPY --from=builder /app/scripts ./scripts

EXPOSE 8080

CMD ["node", "dist/main"]
