# Build stage: compile the Angular application from the lockfile.
FROM node:24.19.0-alpine3.24 AS build

WORKDIR /app
COPY package.json package-lock.json ./
# The build relies on prebuilt binaries only: no third-party install script runs.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

# Runtime stage: static files behind an unprivileged nginx, no Node.js.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/web/browser /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1
