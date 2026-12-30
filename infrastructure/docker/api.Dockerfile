FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

RUN pnpm install --frozen-lockfile --prod=false

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN pnpm --filter @med-easy/shared build && pnpm --filter @med-easy/api build

FROM node:22-bookworm-slim
ENV NODE_ENV=production
RUN corepack enable
WORKDIR /repo
COPY --from=build /repo /repo
USER node
EXPOSE 4000
WORKDIR /repo/apps/api
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD node -e "fetch('http://localhost:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/main.js"]