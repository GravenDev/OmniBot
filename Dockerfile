# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# check=error=true

# ---------------------------------------------------------------------------
# OmniBot — production image
#
# Stages: base → deps (dev+prod) → build → prod-deps → migrator / runtime
# Build:  docker build -t omnibot .
# ---------------------------------------------------------------------------

# Alpine keeps the runtime small. Prisma 7 has no native query engine any more
# (the client goes through node-postgres), so only the migrator carries a
# platform-specific binary: the schema engine, fetched for musl at install.
ARG NODE_IMAGE=node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5

# --- base: pnpm, shared by every stage ------------------------------------
FROM ${NODE_IMAGE} AS base

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=1

WORKDIR /app

# Manifests first: dependency layers stay cached as long as they do not change.
# docs/site/package.json is only needed so that pnpm can validate the workspace
# against the lockfile — the docs site itself is never installed nor shipped.
# docker/migrator/package.json lists the migrator's dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY docs/site/package.json ./docs/site/package.json
COPY docker/migrator/package.json ./docker/migrator/package.json

# pnpm at the version `packageManager` pins in package.json (`pnpm@x.y.z`, a
# valid npm spec), installed with the image's npm: Node no longer ships
# corepack from v25 on.
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"

# --- deps: full dependency graph (dev included), used to build -------------
FROM base AS deps

# The store cache is keyed per target platform: a multi-arch build runs this
# stage once per platform, and they must not share a store holding native
# binaries built for the other one.
ARG TARGETPLATFORM
RUN --mount=type=cache,id=pnpm-store-${TARGETPLATFORM},target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --filter omni-bot

# --- build: generate the Prisma client, compile TypeScript ---------------
FROM deps AS build

COPY tsconfig.json prisma.config.ts ./
COPY src ./src

# `pnpm build` = prisma generate → src/generated/prisma (from every *.prisma
#                                  under src/),
#               tsc             → dist/
# No network: dependency code the build runs can neither fetch nor send
# anything. Prisma 7 already fetched its schema engine at install, in `deps`.
RUN --network=none pnpm build

# tsc only emits the .ts files it compiles, so the runtime assets have to be
# placed next to the JavaScript by hand:
#   - i18n bundles (*.json) live next to their module sources,
#   - image assets (fonts, pictures) live in each module's assets/ folder.
# The generated Prisma client is TypeScript under src/, so tsc already emitted
# it. Type declarations are dropped (useless at runtime); .js.map files are kept
# so that production stack traces stay readable.
RUN <<SCRIPT
set -eux
find dist \( -name '*.d.ts' -o -name '*.d.ts.map' \) -delete
cd src
find . -type f \( -name '*.json' -o -path '*/assets/*' \) \
  -not -path './prisma/*' -not -path './generated/*' \
  -exec sh -c 'mkdir -p "/app/dist/$(dirname "$1")" && cp "$1" "/app/dist/$1"' _ {} \;
SCRIPT

# --- prod-deps: runtime dependency tree only ------------------------------
FROM base AS prod-deps

ARG TARGETPLATFORM
RUN --mount=type=cache,id=pnpm-store-${TARGETPLATFORM},target=/pnpm/store,sharing=locked \
    pnpm install --frozen-lockfile --prod --filter omni-bot

# --- migrator-deps: the Prisma CLI and nothing else -----------------------
# `pnpm deploy` extracts, from the frozen lockfile, the dependency tree of the
# docker/migrator workspace package: the Prisma CLI alone. Building on `deps`
# instead would ship the bot's whole dev tooling (TypeScript, lefthook, vite…)
# in an image that only applies migrations.
FROM base AS migrator-deps

ARG TARGETPLATFORM
RUN --mount=type=cache,id=pnpm-store-${TARGETPLATFORM},target=/pnpm/store,sharing=locked \
    pnpm --filter omnibot-migrator deploy --prod /migrator

# --- migrator: short-lived image that applies the Prisma migrations -------
# It carries the Prisma CLI, prisma.config.ts (schema location and connection
# URL from DATABASE_URL), dbinfo.prisma and the migration history. Applying
# migrations needs the datasource, not the models: src/prisma alone is a valid
# schema. npm and npx are removed, as in the runtime image.
FROM ${NODE_IMAGE} AS migrator

RUN rm -r /usr/local/lib/node_modules \
 && rm /usr/local/bin/npm /usr/local/bin/npx

WORKDIR /app
COPY --link --from=migrator-deps /migrator ./
COPY --link prisma.config.ts ./
COPY --link src/prisma ./src/prisma

USER node

# The Prisma binary is invoked directly: the image has no package manager.
CMD ["/app/node_modules/.bin/prisma", "migrate", "deploy"]

# --- runtime: minimal production image ------------------------------------
FROM ${NODE_IMAGE} AS runtime

# tini: real init as PID 1 — forwards SIGTERM to node (the bot closes the
#       Discord client and the Prisma pool on SIGTERM) and reaps zombies.
#
# The bot only ever runs `node`: npm and npx, shipped with the Node image, are
# removed. They are dead weight here, and their bundled dependencies are what
# an image scanner would otherwise keep reporting.
RUN apk add --no-cache tini font-noto-emoji \
 && rm -r /usr/local/lib/node_modules \
 && rm /usr/local/bin/npm /usr/local/bin/npx \
 && addgroup -S -g 10001 omnibot \
 && adduser -S -u 10001 -G omnibot -H -h /app omnibot

ENV NODE_ENV=production

WORKDIR /app

# `#*` subpath imports resolve through package.json; the `development`
# condition is deliberately NOT enabled, so they map to ./dist/*.
# --link, here and in the migrator: these layers do not sit on the base
# image's, so a new Node image rebuilds and pushes the base layers alone.
COPY --link --chown=root:root package.json ./
COPY --link --chown=root:root bootstrap ./bootstrap
COPY --link --from=prod-deps --chown=root:root /app/node_modules ./node_modules
COPY --link --from=build --chown=root:root /app/dist ./dist

# Everything is owned by root and read-only for the unprivileged runtime user.
USER omnibot

# Optional HTTP server for OAuth callbacks (only listens when PUBLIC_URL is set,
# on HTTP_PORT, default 3000).
EXPOSE 3000

# The HTTP server is optional, so health is tracked through a file: every 30 s,
# the bot touches /tmp/omnibot-health when its gateway connection is ready and
# the database answers, and removes it otherwise (src/core/monitoring/).
# Healthy means touched less than 2 minutes ago, so a stuck process turns
# unhealthy too. The start period covers the connection to Discord, before the
# first heartbeat, probed every 2 s meanwhile (Docker Engine 25+; older ones
# ignore it). /tmp is a tmpfs in compose.prod.yaml, the only writable path of
# the read-only root filesystem.
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m --start-interval=2s --retries=3 \
  CMD test -n "$(find /tmp/omnibot-health -mmin -2 2>/dev/null)"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "-c", "node ./bootstrap/validate-env-vars.ts && exec node ./dist/index.js"]
