# Base images come from mirror.gcr.io, Google's mirror of Docker Hub: anonymous Docker Hub
# pulls from GitHub's shared runners failed on Dec 16, 2026. No `# syntax=` line, so BuildKit
# uses its built-in Dockerfile frontend instead of pulling one from Docker Hub.

FROM mirror.gcr.io/oven/bun:1.4.3 AS build
WORKDIR /src/apps/web
COPY package.json /src/package.json
COPY apps/web/package.json apps/web/bun.lock ./
RUN bun install --frozen-lockfile
COPY apps/web ./
RUN bun run build && rm -rf node_modules && bun install --frozen-lockfile --production

FROM mirror.gcr.io/library/node:22-bookworm-slim
WORKDIR /app/apps/web
COPY --from=build /src/apps/web/package.json ./
COPY --from=build /src/apps/web/node_modules ./node_modules
COPY --from=build /src/apps/web/build ./build
USER node
ENV NODE_ENV=production
ENV PORT=3001
EXPOSE 3001
CMD ["node", "build"]
