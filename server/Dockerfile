FROM node:22-bookworm-slim AS base
# Prisma picks its database engine by the OpenSSL it finds; the slim image has none, and it would guess.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build

COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
COPY tsconfig.json ./
COPY src ./src
RUN npx prisma generate
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production

COPY package*.json ./
# Prisma CLI is currently a devDependency and is required by the startup
# migration contract. Keep it in the runtime image until migrations move to a
# dedicated deployment job.
# --include=dev keeps tsx, which the one-off operator commands in scripts/ need
# (provision:first-super-admin, reconcile:payments); NODE_ENV=production would otherwise skip it.
RUN npm ci --include=dev
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
# Source and scripts for the one-off operator commands only; the API itself runs from dist.
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN mkdir -p /app/uploads && chown -R node:node /app
USER node

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=5 CMD node -e "fetch('http://127.0.0.1:4000/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
