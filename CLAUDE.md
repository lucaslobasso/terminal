# CLAUDE.md

Reel is a lightweight, self-hosted alternative to Plex for series, anime and movies. A TypeScript + Preact client (web and Samsung Tizen 5.0+ TV) talks to Jellyfin through its own `MediaApi`, plus a small .NET companion server that stores skip marks and audio/subtitle preferences. Status: v0.1.0, never run on a real TV; the Docker image builds and runs on amd64 (arm64 untested). See README.md for the user view.

## Layout

- `client/`: Vite app. `src/api` (MediaApi, Jellyfin adapter, companion client), `src/player`, `src/ui` (shell, `focus.ts`, `screens/`), `shells/tizen/` (TV packaging, own README).
- `server/Reel.Server/`: companion, .NET 11 Native AOT minimal API + SQLite. `server/Reel.Server.Tests/` holds its tests.
- `docker/`: `Dockerfile`, `compose.yaml`, `.env.example`.

## Commands

- Client (in `client/`): `npm run typecheck`, `npm test`, `npm run build` (web), `npm run build:tizen` (TV build plus the compatibility guard), `npm run package:tizen` (signs the .wgt).
- Server (in `server/`): `dotnet test`, `dotnet run --project Reel.Server` (needs `JELLYFIN_URL`). `server/nuget.config` pins restore to nuget.org.
- Run typecheck, tests and `build:tizen` after client changes. `build:tizen` is the one that catches Tizen breakage.

## Architecture rule

UI and player code depend only on `client/src/api/types.ts` (`MediaApi` and its neutral types). Jellyfin types and calls stay inside `src/api/jellyfin*.ts`. The goal is to swap Jellyfin for Reel's own server without touching the UI. Video never goes through the companion; the device streams from the media server.

## Tizen 5.0 (Chromium 63): hard constraints

Do not use these JS APIs and features:

- `Array.flat`, `Array.flatMap`, `Object.fromEntries`
- `String.replaceAll`, `matchAll`, `trimStart`, `trimEnd`
- `Promise.allSettled`, `Promise.prototype.finally`
- `globalThis`, `queueMicrotask`, `AbortController`, `ResizeObserver`
- `Element.replaceChildren`, `structuredClone`, `.at()`, `loading="lazy"`

Do not use these CSS features:

- flexbox `gap` (use margins); `gap` in grid is also out, use `grid-gap`
- `aspect-ratio`, `inset`, `clamp()`, `min()`, `max()`
- `:focus-visible`, `:is()`, `:where()`, `:has()`
- `backdrop-filter`, CSS nesting

Also:

- `tsconfig.json` `lib` is ES2017 on purpose, so the compiler rejects newer APIs. Do not raise it.
- Preact stays on v10. v11 needs `queueMicrotask`.
- The TV bundle is a single classic script (IIFE, `file://`). `hls.js` and `jassub` may only be imported dynamically (`import()`), behind `if (!__TIZEN__)`, so the TV build drops them. A surviving `import(` fails the guard.
- `npm run build:tizen` runs `shells/tizen/assemble.mjs`, which fails on the forbidden JS and CSS above and only warns on `gap:` (check it is on a grid container). Extend its pattern lists when you add a constraint.

## Focus and navigation (remote control)

- Anything focusable has `data-f` and `tabIndex={-1}`. Arrow keys jump to the nearest `data-f` element in that direction (`ui/focus.ts`, judged by position, no per-screen wiring).
- `data-f-first` marks where focus starts. `data-fk="key"` gives an element a name so code can focus it.
- `data-hscroll` marks a horizontally scrolling row and `data-vscroll` a vertically scrolling page; focus changes scroll them.
- Every screen renders inside `ScreenFrame` (`ui/app.tsx`). It confines navigation to the screen and restores the last focus. Lower screens stay mounted but hidden.
- Screens see key presses first through `useKeys(handler, active)`. Return true to consume.
- Use `TextField` for text input. Arrowing onto it only highlights it; Enter starts editing, so the TV's on-screen keyboard stays closed until then. Do not focus an `<input>` directly.

## TV performance

- Animate only `transform` and `opacity`.
- No per-tick re-renders in the player. Keep time-based state in refs and update the DOM directly.
- Long lists use the virtualised grid in `ui/components.tsx`. Do not render hundreds of cards.
- Size in `rem`. The root font-size is tied to viewport width (`calc(100vw / N)` in `ui/styles.css`), so one layout fits any TV resolution. Avoid raw `px` for layout.

## Server notes

- Native AOT: JSON is source-generated (`ReelJson`). No reflection, no runtime-generated serializers. Add new request and response types to the JSON context.
- `AddEndpointFilter` must be its own statement (`var authed = api.MapGroup(""); authed.AddEndpointFilter(...)`), not chained on `MapGroup(...)`. Chained, the AOT request-delegate generator skips the routes.
- The API is authenticated by validating the Jellyfin token (`X-Reel-Token`) against Jellyfin. Validate every id and value that reaches SQLite.
- Admin-only routes check `JellyfinUser.IsAdmin` (from `Policy.IsAdministrator` on `/Users/Me`, cached with the user id). `/api/yt/stream/*` is in the `media` group, the only place a `?token=` query token is accepted.
- Media is deleted only through Radarr/Sonarr (`DeleteService`), never by touching files; Jellyfin mounts media read-only. Matching and selection logic stays pure (`ArrMatch`, `RemovalPlanner`, `YouTube`, `SettingsUpdate`) and is unit-tested. Upstream calls go through `UpstreamHttp`, which the tests replace with `FakeHttp`; never point tests or manual runs at a live Radarr/Sonarr.
- Upstream JSON shapes live in the separate `UpstreamJson` context (case-insensitive read, camelCase write).
- Optional env vars switch features on (`/api/capabilities`): `JELLYFIN_API_KEY`, `RADARR_URL`+`RADARR_API_KEY`, `SONARR_URL`+`SONARR_API_KEY`, `YT_RESOLVER_URL`, `YT_RESOLVER_TOKEN`.
- Config comes from environment variables: `JELLYFIN_URL` (required; a full URL, or just `:port` meaning "same host the client reached Reel on", which clients resolve in `resolveJellyfinUrl` and which requires `JELLYFIN_INTERNAL_URL`), `JELLYFIN_INTERNAL_URL`, `REEL_PORT` (7335), `REEL_DATA`, `REEL_WEB`.

## Testing and honesty

- Pure logic gets unit tests (Vitest next to the code as `*.test.ts`; xUnit for the server). Skip resolution, track choice, subtitle conversion, focus picking and the Jellyfin mapping already have them.
- Nothing has been verified on a real TV. Be defensive around `webapis.avplay` and other Samsung APIs: wrap calls in try/catch, tolerate missing methods, and never assume firmware behaviour.
- Do not claim something works on TV, or on arm64, until it was run. After changing `docker/Dockerfile`, build it and start the container: the native SQLite library (`libe_sqlite3.so`) must ship next to the binary.

## Do not commit

`.env`, the SQLite data (`docker/data/`, `*.db`, `*-shm`, `*-wal`), `node_modules`, `dist`, `dist-tizen`, `*.wgt`, Tizen certificates. These are in `.gitignore` except `docker/data/` and certificates: keep them out by hand.
