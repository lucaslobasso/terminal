# syntax=docker/dockerfile:1
# Build context: the repository root (docker build -f docker/Dockerfile .)

# 1. Web client
FROM node:22-alpine AS web
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# 2. Companion server, Native AOT
FROM mcr.microsoft.com/dotnet/sdk:11.0-alpine AS server
RUN apk add --no-cache clang build-base zlib-dev
ARG TARGETARCH
WORKDIR /src
COPY server/ server/
RUN case "$TARGETARCH" in \
      arm64) RID=linux-musl-arm64 ;; \
      *)     RID=linux-musl-x64 ;; \
    esac \
 && dotnet publish server/Reel.Server -c Release -r "$RID" -o /out \
 && rm -f /out/*.pdb /out/*.dbg

# 3. Runtime
FROM mcr.microsoft.com/dotnet/runtime-deps:11.0-alpine
RUN addgroup -S reel && adduser -S -G reel -H -s /sbin/nologin reel \
 && mkdir /data && chown reel:reel /data
WORKDIR /app
# The binary plus the native SQLite library (libe_sqlite3.so) published next to it.
COPY --from=server /out/ ./
COPY --from=web /src/client/dist ./wwwroot
ENV REEL_PORT=7335 REEL_DATA=/data REEL_WEB=/app/wwwroot
USER reel
VOLUME /data
EXPOSE 7335
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD sh -c 'wget -q -O /dev/null "http://127.0.0.1:${REEL_PORT}/api/health"' || exit 1
ENTRYPOINT ["/app/reel-server"]
