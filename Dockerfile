FROM node:20-alpine AS build

ENV PNPM_HOME="/pnpm"
ENV PATH="${PNPM_HOME}:${PATH}"
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/ocpp-core/package.json ./packages/ocpp-core/package.json
COPY packages/extensions/ems/package.json ./packages/extensions/ems/package.json
COPY packages/extensions/payments/package.json ./packages/extensions/payments/package.json
COPY packages/extensions/vendors/package.json ./packages/extensions/vendors/package.json

RUN pnpm install --frozen-lockfile

COPY apps/server ./apps/server
COPY apps/web ./apps/web
COPY packages ./packages

RUN pnpm --filter @dsunit/ocpp-core build \
    && pnpm --filter @dsunit/ext-vendors build \
    && pnpm --filter @dsunit/web build \
    && pnpm --filter @dsunit/server build

FROM node:20-alpine AS prod-deps

ENV PNPM_HOME="/pnpm"
ENV PATH="${PNPM_HOME}:${PATH}"
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/ocpp-core/package.json ./packages/ocpp-core/package.json
COPY packages/extensions/ems/package.json ./packages/extensions/ems/package.json
COPY packages/extensions/payments/package.json ./packages/extensions/payments/package.json
COPY packages/extensions/vendors/package.json ./packages/extensions/vendors/package.json

RUN pnpm install --prod --frozen-lockfile --filter @dsunit/server...

FROM node:20-alpine AS runtime

ENV NODE_ENV="production" \
    PORT="3000" \
    DATA_FILE="/app/data/dsunit-state.json" \
    COMMERCIAL_CONFIG_FILE="/app/data/dsunit-commercial-config.json"
WORKDIR /app

RUN apk add --no-cache su-exec

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=prod-deps /app/packages/extensions/vendors/node_modules ./packages/extensions/vendors/node_modules
COPY --from=prod-deps /app/apps/server/package.json ./apps/server/package.json
COPY --from=prod-deps /app/packages/ocpp-core/package.json ./packages/ocpp-core/package.json
COPY --from=prod-deps /app/packages/extensions/vendors/package.json ./packages/extensions/vendors/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/packages/ocpp-core/dist ./packages/ocpp-core/dist
COPY --from=build /app/packages/extensions/vendors/dist ./packages/extensions/vendors/dist
COPY docker/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod 755 /usr/local/bin/docker-entrypoint.sh \
    && mkdir -p /app/data \
    && chown node:node /app/data

EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "apps/server/dist/index.js"]
