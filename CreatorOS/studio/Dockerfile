# syntax=docker/dockerfile:1.7

FROM node:22-alpine AS assets
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vite.config.ts ./
COPY resources ./resources
COPY public ./public
RUN npm run build

FROM golang:1.27 AS build
ENV GOTOOLCHAIN=auto CGO_ENABLED=0
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/app .

FROM alpine:3.21 AS prod
RUN apk add --no-cache ca-certificates tzdata wget \
 && addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build /out/app ./app
COPY --from=assets /src/public ./public
COPY resources/views ./resources/views
RUN mkdir -p storage && chown -R app:app /app
USER app
ENV APP_ENV=production HOST=0.0.0.0 PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8000/health/live || exit 1
CMD ["./app", "serve", "--host", "0.0.0.0", "--port", "8000"]
