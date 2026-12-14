# Annum engine. Built from the repository root (Railway: RAILWAY_DOCKERFILE_PATH=engine/Dockerfile).
FROM node:22-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/mcp/package.json packages/mcp/package.json
COPY engine/package.json engine/package.json
COPY web/package.json web/package.json
RUN npm ci --include-workspace-root -w engine -w packages/sdk
COPY packages/sdk packages/sdk
RUN npm run build -w packages/sdk

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=8788 ANNUM_HOST=:: ANNUM_DB_PATH=/data/annum.sqlite
WORKDIR /repo
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/packages/sdk packages/sdk
COPY package.json ./
COPY engine engine
WORKDIR /repo/engine
EXPOSE 8788
CMD ["node", "--import", "tsx", "src/main.ts"]
