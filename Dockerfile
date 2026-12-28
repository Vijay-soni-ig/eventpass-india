FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package*.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL
ENV VITE_API_URL=${VITE_API_URL}
# Optional https link to the public status page; the footer shows it only when set.
ARG VITE_STATUS_PAGE_URL=""
ENV VITE_STATUS_PAGE_URL=${VITE_STATUS_PAGE_URL}
RUN npm run build
# A copy of the app shell that nginx serves with a 404 status for URLs that are not pages (see nginx.conf).
RUN cp dist/index.html dist/app-not-found.html && node scripts/generate-known-routes.mjs /app/00-known-routes.conf

FROM nginx:1.27-alpine AS runtime
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/00-known-routes.conf /etc/nginx/conf.d/00-known-routes.conf
COPY nginx.conf /etc/nginx/conf.d/default.conf
# nginx.conf includes this file by this exact path.
COPY nginx-security-headers.conf /etc/nginx/nginx-security-headers.conf
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
