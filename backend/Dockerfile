FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --fetch-retries=5 --fetch-timeout=300000 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

COPY tsconfig.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY src ./src

ARG DATABASE_URL=postgresql://build:build@localhost:5432/tableturn
RUN npm run build && cp src/generated/prisma/libquery_engine-linux-musl-openssl-3.0.x.so.node dist/generated/prisma/

FROM node:22-alpine AS production

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --fetch-retries=5 --fetch-timeout=300000 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

COPY --from=builder /app/dist ./dist

EXPOSE 5000

CMD ["npm", "start"]



