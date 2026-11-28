# Single-container DueDateBuddy: web app + coach scheduler + embedded database.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production RUN_SCHEDULER=1 PORT=3000
COPY --from=build /app ./
# Embedded database lives here; mount a volume so it survives updates.
VOLUME ["/app/.data"]
EXPOSE 3000
CMD ["npm", "start"]
