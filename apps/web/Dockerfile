# Storefront image for AWS (infra/). Build context: this folder.
#   docker build -t driftbean-web --build-arg AUTH0_DOMAIN=... --build-arg AUTH0_CLIENT_ID=... \
#     --build-arg AUTH0_AUDIENCE=... --build-arg APP_BASE_URL=https://... --build-arg CARTS_API_URL=https://... apps/web
#
# `npm run build` writes poppy.json from these values (scripts/ensure-poppy-config.mjs) and Next bundles it, so they are
# build arguments. They are public: the discovery document publishes them. Secrets are not build arguments; the stack
# passes AUTH0_SECRET and AUTH0_CLIENT_SECRET to the running task from Secrets Manager.

FROM node:22-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ARG AUTH0_DOMAIN
ARG AUTH0_CLIENT_ID
ARG AUTH0_AUDIENCE
ARG APP_BASE_URL
ARG CARTS_API_URL
# The Auth0 client is created while Next prerenders, and it insists on these being set. Build-only placeholders, the
# same ones CI uses, set for this command alone: they are not in any image layer, and the final stage doesn't have them.
RUN AUTH0_SECRET=build-placeholder-build-placeholder-0123456789 AUTH0_CLIENT_SECRET=build-placeholder npm run build \
  && npm cache clean --force

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
# The whole built folder, node_modules included: `next start` loads next.config.ts at run time.
COPY --from=build --chown=node:node /app ./
EXPOSE 3000
USER node
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0"]
