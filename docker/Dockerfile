# syntax=docker/dockerfile:1
# Build context: the repository root (docker build -f docker/Dockerfile .)

# 1. Web client
FROM node:22-alpine AS web
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
# transit:verify also checks the vendored Windows app icons (windows/Terminal.Windows/).
COPY windows/Terminal.Windows/*.ico windows/Terminal.Windows/*.png /src/windows/Terminal.Windows/
# ... and the vendored PIN gate server file (server/Terminal.Server/Transit/TransitAuth.cs).
COPY server/Terminal.Server/Transit/ /src/server/Terminal.Server/Transit/
# build:tizen also writes dist-tizen/tv/ (manifest.json, app.js, app.css): the update the TV app
# downloads from /tv/ (client/shells/tizen/README.md, "Updates").
RUN npm run transit:verify && npm run build && npm run build:tizen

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
 && dotnet publish server/Terminal.Server -c Release -r "$RID" -o /out \
 && rm -f /out/*.pdb /out/*.dbg

# 3. Runtime
FROM mcr.microsoft.com/dotnet/runtime-deps:11.0-alpine
LABEL org.opencontainers.image.source="https://github.com/lucaslobasso/terminal"
LABEL org.opencontainers.image.description="Terminal: Jellyfin client for Samsung TVs, browsers and Windows, with its companion server"
LABEL org.opencontainers.image.licenses="MIT"
RUN addgroup -S terminal && adduser -S -G terminal -H -s /sbin/nologin terminal \
 && mkdir /data /transit && chown terminal:terminal /data /transit
WORKDIR /app
# The binary plus the native SQLite library (libe_sqlite3.so) published next to it.
COPY --from=server /out/ ./
COPY --from=web /src/client/dist ./wwwroot
COPY --from=web /src/client/dist-tizen/tv ./wwwroot/tv
ENV TERMINAL_PORT=7335 TERMINAL_DATA=/data TERMINAL_WEB=/app/wwwroot
USER terminal
VOLUME /data
# /transit: the shared PIN users file (users.json); mount the same volume into every transit app.
VOLUME /transit
EXPOSE 7335
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD sh -c 'wget -q -O /dev/null "http://127.0.0.1:${TERMINAL_PORT}/api/health"' || exit 1
ENTRYPOINT ["/app/terminal-server"]
