# Stage 1: build the React app into plain HTML, CSS and JavaScript files.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: nginx serves those files and forwards /api to the backend, so the browser talks to
# one address (no CORS), like the Vite dev server does in development.
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
