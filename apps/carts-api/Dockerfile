# Carts API image for AWS (infra/). Build context: this folder.
#   docker build -t driftbean-carts-api apps/carts-api
# Configuration comes from the environment at run time (docs/deploy.md#environment); no .env file is copied in.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# tsx runs the TypeScript source as-is (npm start does the same), and it is a devDependency, so install those too.
RUN npm ci --include=dev --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
ENV PORT=4001
EXPOSE 4001
USER node
# node itself is PID 1 (not npm), so ECS's SIGTERM reaches the server directly.
CMD ["node", "--import", "tsx", "src/server.ts"]
