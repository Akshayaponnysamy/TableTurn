FROM node:22-alpine AS builder

WORKDIR /app
RUN apk add --no-cache openssl

COPY package*.json ./
RUN npm ci --fetch-retries=5 --fetch-timeout=300000 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

COPY tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY scripts ./scripts
COPY src ./src

# prisma generate needs a value for DATABASE_URL but does not connect.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm run build

FROM node:22-alpine AS production

WORKDIR /app
RUN apk add --no-cache openssl

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --fetch-retries=5 --fetch-timeout=300000 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

COPY prisma.config.ts ./
COPY prisma ./prisma
COPY --from=builder /app/dist ./dist

EXPOSE 5000

# Apply pending migrations, then start the server.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
