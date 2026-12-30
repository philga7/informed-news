# Base images come from mirror.gcr.io, Google's mirror of Docker Hub: anonymous Docker Hub
# pulls from GitHub's shared runners failed on Dec 16, 2026. No `# syntax=` line, so BuildKit
# uses its built-in Dockerfile frontend instead of pulling one from Docker Hub.

FROM mirror.gcr.io/library/node:22-bookworm-slim AS server-build
WORKDIR /src/mvp/server
COPY mvp/server/package.json mvp/server/package-lock.json ./
RUN npm ci
COPY mvp/server/tsconfig.json mvp/server/tsconfig.build.json ./
COPY mvp/server/src ./src
RUN npm run build

FROM mirror.gcr.io/oven/bun:1.4.3 AS web-build
WORKDIR /src/apps/web
COPY apps/web /src/apps/web
RUN bun install --frozen-lockfile && bun run build

FROM mirror.gcr.io/library/node:22-bookworm-slim
WORKDIR /app
COPY mvp/server/package.json mvp/server/package-lock.json /app/mvp/server/
WORKDIR /app/mvp/server
RUN npm ci --omit=dev && npm cache clean --force
COPY package.json /app/package.json
COPY mvp/server/config /app/mvp/server/config
COPY feeders/sources.json /app/feeders/sources.json
COPY --from=server-build /src/mvp/server/dist /app/mvp/server/dist
COPY --from=web-build /src/apps/web/build /app/apps/web/build
COPY --from=web-build /src/apps/web/package.json /app/apps/web/package.json
RUN mkdir -p /app/mvp/data && chown -R node:node /app
USER node
ENV NODE_ENV=production
ENV PORT=3001
ENV WEB_BUILD_DIR=/app/apps/web/build
ENV PUBLIC_SHELL_OWNS_BRIEF=1
EXPOSE 3001
CMD ["node", "dist/index.js"]
