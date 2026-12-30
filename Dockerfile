FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY src ./src
COPY tsconfig.build.json ./
RUN npm run build && npm prune --omit=dev --legacy-peer-deps --no-audit --no-fund
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package*.json ./
COPY migrations ./migrations
COPY public ./public
USER node
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node","dist/server.js"]
