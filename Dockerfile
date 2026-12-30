# -------- Stage 1: Build --------
FROM node:24-slim AS builder
RUN corepack enable && corepack prepare pnpm@10.15.0 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-veriwa,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src

RUN pnpm run build

# -------- Stage 2: Runtime --------
FROM node:24-slim AS runner
RUN corepack enable && corepack prepare pnpm@10.15.0 --activate
WORKDIR /app

ENV NODE_ENV=production

COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm-veriwa,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --prod --frozen-lockfile

COPY --from=builder /app/dist ./dist
COPY web ./web
COPY data/brand_allowlist.json data/shortlink_domains.json data/confusables_subset.json data/mock_grounding_fixtures.json ./data/
RUN chown -R node:node /app

USER node

EXPOSE 3000

CMD ["node", "dist/index.js"]
