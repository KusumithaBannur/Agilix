# Stage 1: compile the TypeScript. Dev dependencies (TypeScript, types) are only needed here.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Stage 2: the image that runs. Only production dependencies and the compiled JavaScript.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# Run as the image's unprivileged "node" user, not as root.
USER node
EXPOSE 3000
# Settings (database, JWT_SECRET, ...) come from environment variables, not from a .env file.
CMD ["node", "dist/index.js"]
