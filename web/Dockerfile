# Annum site. Built from the repository root (Railway: RAILWAY_DOCKERFILE_PATH=web/Dockerfile).
# NEXT_PUBLIC_* values are inlined at build time, so they arrive as build arguments.
FROM node:22-bookworm-slim AS build
ARG NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_GITHUB_URL NEXT_PUBLIC_X_URL NEXT_PUBLIC_BUY_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_GITHUB_URL=$NEXT_PUBLIC_GITHUB_URL \
    NEXT_PUBLIC_X_URL=$NEXT_PUBLIC_X_URL NEXT_PUBLIC_BUY_URL=$NEXT_PUBLIC_BUY_URL NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/mcp/package.json packages/mcp/package.json
COPY engine/package.json engine/package.json
COPY web/package.json web/package.json
RUN npm ci --include-workspace-root -w web -w packages/sdk --ignore-scripts
COPY packages/sdk packages/sdk
COPY docs docs
COPY web web
RUN npm run build -w packages/sdk && npm run build -w web

FROM node:22-bookworm-slim
ENV NODE_ENV=production PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY --from=build /repo/node_modules node_modules
COPY --from=build /repo/packages/sdk packages/sdk
COPY --from=build /repo/package.json ./
COPY --from=build /repo/web web
COPY --from=build /repo/docs docs
WORKDIR /repo/web
EXPOSE 3000
CMD ["sh", "-c", "exec ../node_modules/.bin/next start -p ${PORT} -H 0.0.0.0"]
