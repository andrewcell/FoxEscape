FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --include=dev --no-fund --no-audit
COPY mobile.ts tsconfig.json ./
COPY web/ ./web/
RUN npm run build:web

FROM golang:1.27-bookworm AS build
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY migrations/*.sql ./migrations/
COPY --from=web /app/dist/ ./dist/
COPY web/*.html web/panel.css web/logo.png ./web/
COPY assets/logos/03-open-globe.svg ./assets/logos/03-open-globe.svg
RUN CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/foxescape .

FROM debian:bookworm-slim AS runtime
ENV HOST=0.0.0.0 PORT=3030 DATABASE_URL=sqlite:/app/data/foxescape.sqlite
WORKDIR /app
RUN mkdir -p /app/data && chown 1000:1000 /app/data && chmod 0700 /app/data
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /usr/local/bin/foxescape /usr/local/bin/
USER 1000:1000
EXPOSE 3030
CMD ["foxescape"]
