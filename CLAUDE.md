# CLAUDE.md

Terminal is a lightweight, self-hosted alternative to Plex for series, anime and movies. A TypeScript + Preact client (web and Samsung Tizen 5.0+ TV) talks to Jellyfin through its own `MediaApi`, plus a small .NET companion server that stores skip marks and audio/subtitle preferences. Status: v0.1.0, never run on a real TV; the Docker image builds and runs on amd64 (arm64 untested). See README.md for the user view.

## Layout

- `client/`: Vite app. `src/api` (MediaApi, Jellyfin adapter, companion client), `src/player`, `src/ui` (shell, `focus.ts`, `screens/`), `shells/tizen/` (TV packaging, own README).
- `server/Terminal.Server/`: companion, .NET 11 Native AOT minimal API + SQLite. `server/Terminal.Server.Tests/` holds its tests.
- `windows/Terminal.Windows/`: Windows app, a thin WebView2 client of the Docker server (never a server). `MainForm.cs` (retry page, fullscreen messages, media keys, tray), `WindowChrome.cs` (frameless window, below), `Settings.cs` (`%LOCALAPPDATA%\Terminal\terminal.json`: `server`, `devtools`). `windows/install.ps1`, `windows/publish.ps1`. The client detects it with `isWindowsApp` (`platform.ts`, `chrome.webview`); fullscreen goes through `src/fullscreen.ts`, media keys through `setMediaSession`. Icons come from transit-ui (vendored, never edit).
- `docker/`: `Dockerfile`, `compose.yaml`, `.env.example`.

## Frameless window (Windows app)

The window has no native title bar (transit-ui 0.3.3, docs/integration.md section 11 there). `windows/Terminal.Windows/WindowChrome.cs` (the same file in Terminal, Tube and Line; keep them in step) removes the caption in `WM_NCCALCSIZE` (side and bottom frames stay: native resize, DWM shadow, Win11 corners), and a transparent layered child window above the WebView2 (`WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP`, clipped to the page's rects) answers `WM_NCHITTEST` with `HTCAPTION` / `HTMINBUTTON` / `HTMAXBUTTON` / `HTCLOSE` / `HTTOP*` and forwards the non-client mouse to the form, so `DefWindowProc` drags, Aero-snaps, maximizes on double-click and shows Snap Layouts. Why not WebView2's `app-region: drag`: it only drags (no caption buttons, so no Snap Layouts), and the WebView2 child HWND hides the page from the form's own hit testing. Do not call `DwmExtendFrameIntoClientArea` (measured: it stops the Snap Layouts flyout). `app.manifest` declares Windows 10/11; a layered child window needs it. The page side is transit `WindowControls` (mounted in `App` with `webviewBridge` from `platform.ts`, hidden while the player is fullscreen); it reports its drag / button rects as `{type:'chrome'}` and posts `window:min|max|close`; the host answers `window-state:*`, `window-active:*`, `window-hover:*`, `window-press:*`. The retry page carries `WindowChrome.PageCaption` (drag bar + the same buttons). `--data-dir <folder>` runs a separate dev instance (own WebView2 profile, window.json, single-instance lock). Placement: `MainForm.EnsureOnScreen` moves the window onto the screen under the cursor when its top strip is on no screen (tray show, display change, second launch); a second launch sets the named event `<lock>.Show` (falls back to `FindWindow`).

## Commands

- Client (in `client/`): `npm run typecheck`, `npm test`, `npm run build` (web), `npm run build:tizen` (TV build plus the compatibility guard, also writes the `/tv/` update bundle), `npm run wgt` (unsigned .wgt for Apps2Samsung), `npm run package:tizen` (signs the .wgt with a Tizen Studio certificate), `npm run transit:verify` (vendored transit-ui unchanged).
- Windows (repo root): `dotnet build windows/Terminal.Windows -c Release` (0 warnings, warnings are errors), `pwsh windows/publish.ps1` (into `dist-windows/`), `pwsh windows/install.ps1`. The Dockerfile web stage copies `windows/Terminal.Windows/*.ico|*.png` because `transit:verify` checks them.
- Server (in `server/`): `dotnet test`, `dotnet run --project Terminal.Server` (needs `JELLYFIN_URL`). `server/nuget.config` pins restore to nuget.org.
- Run typecheck, tests and `build:tizen` after client changes. `build:tizen` is the one that catches Tizen breakage.

## Architecture rule

UI and player code depend only on `client/src/api/types.ts` (`MediaApi` and its neutral types). Jellyfin types and calls stay inside `src/api/jellyfin*.ts`. The goal is to swap Jellyfin for Terminal's own server without touching the UI. Video never goes through the companion; the device streams from the media server.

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
- `npm run build:tizen` runs `shells/tizen/assemble.mjs`, which fails on the forbidden JS and CSS above and only warns on `gap:` (check it is on a grid container). Extend its pattern lists when you add a constraint. It also writes the transit-ui fonts out to `app/fonts/` (the library build inlines them) and checks every `url()` in `app.css`.
- transit-ui's stricter CSS lint: `node ../transit-ui/tools/lint-css.mjs src` (from `client/`).
- TV updates: the installed app is a shell (`shells/tizen/index.html` + `boot.js`, plain ES5) that starts the UI cached in IndexedDB or the bundled one; the UI updates itself from the server's `/tv/` (`dist-tizen/tv/`). The generic pieces come from transit-ui (vendored, never edit): `shells/tizen/boot.js`, `wgt.mjs`, `assemble-shell.mjs` and `src/ui/transit/src/shell/` (`shell.ts`, `update.tsx`, `remote-log.ts`). Terminal's own: `src/app-config.json` (+ `app-config.ts`, imported first in `main.tsx`; never change `dbName`/`stateKey`, installed TVs use them), `ui/update.tsx` (wires the shared UI to `useApp`/`useKeys`/focus), `index.html`, `config.xml`, `assemble.mjs` (pattern lists, fonts, `SHELL_MIN`). The UI accepts both `window.__transitShell` and the legacy `__terminalShell` of pre-0.2.0 installs. Bump `SHELL_VERSION` (in transit-ui's boot.js) only when the loader API, `index.html` or `config.xml` changes, and `SHELL_MIN` (assemble.mjs) only when the UI needs that newer shell: both force a reinstall with Apps2Samsung. See `shells/tizen/README.md`, "Updates". The UI must call `markReady()` early (App does) or the loader rolls back.

## Focus and navigation (remote control)

- Anything focusable has `data-f` and `tabIndex={-1}`. Arrow keys jump to the nearest `data-f` element in that direction (`ui/focus.ts`, judged by position, no per-screen wiring).
- `data-f-first` marks where focus starts. `data-fk="key"` gives an element a name so code can focus it.
- `data-hscroll` marks a horizontally scrolling row and `data-vscroll` a vertically scrolling page; focus changes scroll them.
- Every screen renders inside `ScreenFrame` (`ui/app.tsx`). It confines navigation to the screen (plus the shell nav: its root has `data-f-base`, see transit-ui `focus-shell.ts`) and restores the last focus. Lower screens stay mounted but hidden. Left from the content enters the rail on the current tab (Down into the phone bar); Right (Up) returns to where the focus was.
- Screens see key presses first through `useKeys(handler, active)`. Return true to consume.
- `installKeysMode()` (transit-ui, called in `main.tsx`) shows focus rings on desktop only after keyboard use; the TV (`html.tv`) always shows them. `data-keep` marks a block (hero text, detail info) that `reveal()` in `focus.ts` never leaves half cut by the top edge when it scrolls a page.
- Hovering with the mouse moves the focus (`app.tsx`), so there is no separate hover style: style `:focus` only.
- Items with actions carry `data-menu` and listen for `MENU_EVENT` (`components.tsx`; `Card` and `VirtualGrid` take `onMenu`). `app.tsx` sends the event on a long Enter press (600 ms, `ui/longpress.ts`; short presses click on release, and until a key release has been seen Enter clicks on press), on the `menu` action (Tools 10135 and red 403 on Tizen, registered in `platform.ts`; the context-menu key 93 in a browser) and on right-click. `AppCtx.openActions` shows the sheet (`ui/sheet.tsx`); which actions appear is decided in `ui/actions.ts` from `AppCtx.features` (companion capabilities, all false without one).
- Overlays (action sheet, dialogs) push their own focus scope and handle Back through `useKeys`; give the focus back to the opener on close.
- Player keys beyond the arrows: Channel Up/Down (427/428, registered in `platform.ts`; Page Up/Down in a browser) are the `chup`/`chdown` actions, next/previous chapter. Up/Down on the seek bar stay focus moves. With the full controls brought up by the mouse, Left/Right keep seeking until Up, Down or Enter.
- Global keyboard shortcuts are matched by pure helpers in `ui/shortcuts.ts` and handled at the top of `onKeyDown` in `app.tsx`, before the text-field early return. **Alt+L** opens search (or focuses and selects its input when already there) through a module-level callback that `Main` sets, since `onKeyDown` lives outside the app tree.
- Use `TextField` for text input. Arrowing onto it only highlights it; Enter starts editing, so the TV's on-screen keyboard stays closed until then. Do not focus an `<input>` directly.

## Styling (transit-ui)

- The look comes from transit-ui, the design system shared with Tube, Line and Route, vendored into `client/src/ui/transit/` by `node ../transit-ui/sync.mjs terminal` (also `client/public/` icons and `shells/tizen/icon.png`). Never edit those files: fix transit-ui and sync again. `npm run transit:verify` fails on any drift (the Docker build runs it).
- Load order (`main.tsx`): transit `fonts.css`, `tokens.css`, `accent.css`, `base.css`, `nav.css`, then `ui/styles.css` and `ui/player.css`. Since transit-ui 0.4.0 surfaces are solid (no blur, sheen, glow or ambient gradients; see transit-ui `DESIGN.md`); never put `backdrop-filter` or blur in app CSS. Floating surfaces use transit's solid `.glass` / `.glass-bar` / `.glass-pill` (legacy names: skip button, next card, captions); the player's `.osd-panel` is a plain bottom scrim over the video; see transit-ui docs/integration.md section 10. Tokens (colours with `--*-rgb` twins for scrims, `--s1..--s7`, `--fs-xs..--fs-2xl`, radii, `--shadow-*`, `--dur-*`/`--ease-*`, z-scale, `--ring`) and the root font-size live in `tokens.css`. No raw colours, durations or shadows in the app CSS; Terminal-only tokens (card sizes, seek-bar zones, video/subtitle black and white) are at the top of `styles.css`.
- Use base.css components before writing CSS: `.btn` (+ `btn-primary`, `btn-sm`, `btn-ghost`, `btn-chip`, `btn-icon`, `btn-danger`; `Button` in `components.tsx`), `.chip`, `.badge`, `.progress`, `.card*`, `.list-item`, `.field` (`TextField`), `.toggle`, `.spinner`, `.skeleton`, `.empty`/`.error` (`Message`), `.sheet` + `.sheet-backdrop`, `.dialog`, `.toast`. The player's track menu and toast are the shared sheet and toast.
- Font: Fira Code with ligatures. Put `.no-liga` on literal text (addresses, pairing codes, track/codec names, resolutions); inputs already have it. Text subtitle cues (`.sub-cue`) keep ligatures on.
- Card sizes (`--poster-w`, `--thumb-w`, `--card-gap`, `--card-row-gap`, `--card-meta-h`) are read by `VirtualGrid`, so rows and grids match. Change them only there.
- Icons: transit-ui `Icon` (`ui/transit/src/Icon.tsx`, canonical kebab-case names from its `icons.ts`). Missing glyphs go into transit-ui. The player controls are round icon-only `.pbtn` buttons (`btn()` in `PlayerScreen.tsx`) whose label shows as a caption under the focused button, since a remote cannot hover.
- Shell nav: transit-ui `<Nav variant="cinematic">`, mounted once in `Main` (`app.tsx`) inside `.app-shell`, with the screens in `.app-stage`. A rail at >=900px and on `html.tv` (set in `main.tsx` on Tizen, `?tv=1` in dev), a bottom bar below. Items (`navItems` in `ui/tabs.ts`): Search, Home, one per real Jellyfin library from `api.libraries()` (`mapLibraries`: movies, tvshows, mixed/homevideos; the mock has Movies and Shows), Watchlist (when `features.letterboxd`), Queue (admin, with request or trending; `screens/Queue.tsx` = the Arr download queue, moved out of Search), then Settings in the footer; no "Library" collapse item and no profile item. The phone bar puts Search in the middle (`barOrder`, transit `centerOrder`: Home, Movies, Search, Shows, Settings); libraries past its 6 slots are rail-only. The lit tab is `tabOf(stack[0].route)`; `nav.tab()` replaces the root, or pops to it and scrolls to the top when it is already the root. Home and Detail pass `bleed` to `ScreenFrame` and run under the rail; content offsets use `var(--content-left)`. Player and trailer set `.nav-off`. Nav footer: Settings, then `status` = media server reachability from `useLibraries` (loaded / failing) next to the clock. The signed-in user (picture from `api.userImageUrl`, else the initial) and Switch user / sign out are the Profile panel at the top of Settings (`ProfilePanel` in `screens/Settings.tsx`).
- `html.tv-video` makes the page see-through for AVPlay; only set it when the AVPlay player is in use.

## Mock mode (development)

`npm run dev`, then open `/?mock=1`: `api/mock.ts` serves generated fixtures with SVG artwork, so every screen renders without a server. `&nocomp=1` drops companion features, `&video=<url>` gives playback a real file. `app.tsx` reaches it only behind `import.meta.env.DEV`, so builds drop it; keep `mock.ts` free of top-level side effects.

## TV performance

- Animate only `transform` and `opacity`.
- No per-tick re-renders in the player. Keep time-based state in refs and update the DOM directly.
- Long lists use the virtualised grid in `ui/components.tsx`. Do not render hundreds of cards.
- Size in `rem`. The root font-size is tied to viewport width (`tokens.css`: `100vw / 120` at 1280px and up and on TV), so one layout fits any TV resolution. Avoid raw `px` for layout.

## PIN gate (transit-ui 0.5.0)

The shared transit sign-in (transit-ui `docs/integration.md` section 12). Off until the server has `TRANSIT_SECRET`; not required while there is no user.

- Server: `server/Terminal.Server/Transit/TransitAuth.cs` (vendored, never edit). `Program.cs`: `TransitAuth.RunCli(args)` first, `AddTransitAuth` (AppName "Terminal", `/api/health` added to OpenPaths for the Docker healthcheck; `/tv` and `/api/log` are open by default), `UseTransitAuth()` right after CORS (`WithTransitHeaders("X-Terminal-Token", "X-Reel-Token")`), `MapTransitAuth()`. The Jellyfin-token filter (`Auth`) still runs underneath: the gate decides who may call `/api`, the Jellyfin token decides which Jellyfin user. `?tt=` (media token) passes the gate on any GET under `/api`; `/api/yt/stream` still needs `?token=`. Tests: `GateTests.cs` (`GatedApp` swaps in a `TransitAuth` with a secret and device key). Dockerfile: `/transit` writable by the `terminal` user and a volume; the web stage COPYs `server/Terminal.Server/Transit/` (transit:verify checks it).
- Client: `main.tsx` wraps `<App/>` in `AuthGate` (base `''`, appName "Terminal") except on Tizen, which only learns the server at Connect and always sends the device key. `src/auth.ts` (device header, `'omit'` credentials with a key else `'same-origin'`, media token for the installed TV: `startMediaToken` in `Main`, `companionMediaUrl` on `ytStreamUrl`, the only media URL Terminal serves; Jellyfin images, subtitles and video go to Jellyfin directly and are not gated). `CompanionExtras.call` and `probeCompanion` send the headers; a 401 calls `notifyUnauthorized()`. Settings: `AccountPanel` and `UsersPanel` (`ui/auth-ui.tsx`, with the Jellyfin user field; Users hidden on the TV).
- Jellyfin mapping (`api/gate-map.ts`): `transitProfile` reads the signed-in PIN user's `jellyfinUser` (state + admin users list); `Connect` signs that profile in once (same path as a profile press, so a password is still asked for) unless the user chose "Switch user" (`setSkipAutoProfile`); `App` drops a saved session of another profile when a different PIN user (`terminal.gateUser`) signed in (`shouldResetSession`). Web only, never for devices.
- TV: `SHELL_VERSION` 2 (`app-config.test.ts`). `SHELL_MIN` stays 1; raise it to 2 once every TV has the new `.wgt` (`TRANSIT_DEVICE_KEY=<key> npm run wgt`). An old install has no key and gets 401s until reinstalled.
- Windows host: `terminal.json` `deviceKey` becomes `X-Transit-Device` on every request to the server origin only (`MainForm.Start`, all resource contexts and source kinds); `install.ps1 -DeviceKey`, else `TRANSIT_DEVICE_KEY` from the `.env` file in `$env:TRANSIT_ENV_FILE` (the script also has a hardcoded private-stack fallback path), merged into the existing json, never printed.

## Server notes

- Native AOT: JSON is source-generated (`TerminalJson`). No reflection, no runtime-generated serializers. Add new request and response types to the JSON context.
- `AddEndpointFilter` must be its own statement (`var authed = api.MapGroup(""); authed.AddEndpointFilter(...)`), not chained on `MapGroup(...)`. Chained, the AOT request-delegate generator skips the routes.
- The API is authenticated by validating the Jellyfin token (`X-Terminal-Token`) against Jellyfin. Validate every id and value that reaches SQLite.
- Admin-only routes check `JellyfinUser.IsAdmin` (from `Policy.IsAdministrator` on `/Users/Me`, cached with the user id). `/api/yt/stream/*` is in the `media` group, the only place a `?token=` query token is accepted.
- Media is deleted only through Radarr/Sonarr (`DeleteService`), never by touching files; Jellyfin mounts media read-only. A Jellyfin item maps to its *arr entry by TVDB/TMDb/IMDb id, then by path tail (series folder name; movie folder + file name), since Jellyfin (`/media/...`) and the *arr apps (`/data/...`) see the same disk under different roots. Items added by hand and never imported are not deletable (404 says so). Every manual delete, and every refused POST/PUT/DELETE under `/api` (`RequestLog`, with whether the device key came along), is logged at Warning, so `docker logs terminal` shows it; the client also sends `delete`/`companion` lines to the remote log. Matching and selection logic stays pure (`ArrMatch`, `RemovalPlanner`, `YouTube`, `SettingsUpdate`) and is unit-tested. Upstream calls go through `UpstreamHttp`, which the tests replace with `FakeHttp`; never point tests or manual runs at a live Radarr/Sonarr.
- Upstream JSON shapes live in the separate `UpstreamJson` context (case-insensitive read, camelCase write).
- Optional env vars switch features on (`/api/capabilities`): `JELLYFIN_API_KEY`, `RADARR_URL`+`RADARR_API_KEY`, `SONARR_URL`+`SONARR_API_KEY`, `YT_RESOLVER_URL`, `YT_RESOLVER_TOKEN`, `UNMANIC_URL` (+ `TRANSCODE_TARGET_CODEC`, default hevc; `GET /api/transcode/{id}` in `Transcode.cs`), `TMDB_API_KEY` (trending + popular-anime rows, cast and backdrops on the discover page, Argentine streaming providers on those rows and the page via `RequestService.Providers.cs` + `WatchProviders.cs`, cached 12 h, null when unknown; adding itself only needs Radarr/Sonarr). Adding, cancel, download progress and the discover page (`RequestService`, pure logic in `DiscoverMap`, `ProgressMap`, `DetailMap`) is admin-only and uses saved defaults with no dialogs, except the season picker for series (`monitor` all|first|latest|pick on `POST /api/request`; pick sends Sonarr `addOptions.monitor = "skip"` so the per-season flags decide, latest sends `lastSeason` (Sonarr v4); season 0 is never monitored; no `monitor` = saved `seriesMonitor`). Dismissals (`/api/discover/dismissed`, table `discover_dismissed`) are per user and need no admin; they filter the trending rows on the server.
- Letterboxd sync (owner only, needs `JELLYFIN_API_KEY` and the auto-remove owner profile): `Letterboxd.cs` (pure: RSS parser, RFC 4180 `Csv`, export zip merge, `LetterboxdMatch`, `LetterboxdPlanner`), `LetterboxdService.cs` (`LetterboxdSync`, daily `LetterboxdSyncService`, `/api/letterboxd/*` via `MapLetterboxd`), `Store.Letterboxd.cs` (tables `letterboxd_entries`, `letterboxd_unmatched`; settings keys `letterboxdUser`, `letterboxdEnabled`, `letterboxdLastSync`). Own JSON contexts `LetterboxdJson` / `LetterboxdUpstreamJson`. Marks unplayed library movies played on the watched date (`POST /UserPlayedItems/{id}`, pre-10.9 `/Users/{u}/PlayedItems/{id}` on 404), never un-marks, adds owner `watched` dismissals, and returns an auto-remove preview (`AutoRemover.PlanAsync` with `alsoPlayed`). The RSS sync only marks movies already in the library on the watched date (`DateCreated`), so a re-download of an old watch is not auto-removed at once; the export import marks all. `LetterboxdScrape.cs`: `LetterboxdScraper` reads the watchlist and the auto-download list (`letterboxdList`, default `to-download`) page by page and film pages for details (tables `letterboxd_films`, `letterboxd_watchlist`, `letterboxd_list`; pure `LetterboxdHtml`, `LetterboxdLists`), about one request a second with a browser User-Agent (all Letterboxd requests use it); missing details first, then at most 200 older than 14 days per run. `LetterboxdSyncService` runs RSS + scrape once a day; `POST /api/letterboxd/sync` starts the scrape in the background. `GET /api/letterboxd/watchlist` (any user) reuses the trending enrichment (`RequestService.EnrichTmdbAsync`). `GET /api/letterboxd/radarr-list?token=` is Radarr's list feed: mapped on the open `api` group (no Jellyfin token) and in the PIN gate's OpenPaths, guarded by `letterboxdFeedToken` (constant-time compare).
- Letterboxd client: `api/letterboxd.ts` (types, wire mappers, pure helpers: stars, dates, scrape text; tested), `Extras.letterboxd*` in `companion.ts` (`/api/capabilities` has `letterboxd` = the media server key is set), `ui/letterboxd-settings.tsx` (Settings panel, admin, polls status every 2 s while a sync or scrape runs, export upload web only), `ui/letterboxd.tsx` ("Your Letterboxd" block on movie pages, nothing on 404), `ui/screens/Watchlist.tsx` (nav item after the libraries, only when `features.letterboxd`; a `VirtualGrid` of `DiscoverCardContent` cards, so Add, progress and the long-press menu match Search). Mock: `MockExtras` (`?mock=1`).
- Config comes from environment variables: `JELLYFIN_URL` (required; a full URL, or just `:port` meaning "same host the client reached Terminal on", which clients resolve in `resolveJellyfinUrl` and which requires `JELLYFIN_INTERNAL_URL`), `JELLYFIN_INTERNAL_URL`, `TERMINAL_PORT` (7335), `TERMINAL_DATA`, `TERMINAL_WEB`.

## Renamed from Reel

The app was called Reel. `rg -i reel` should only find these compatibility paths, their tests and this note; keep each one commented:

- Server env vars: `TERMINAL_*` first, then the deprecated `REEL_*` (`TerminalOptions.Own`).
- Auth header: `X-Terminal-Token`, else `X-Reel-Token` (`Program.cs` Auth filter; CORS allows both).
- `/api/config` returns `terminal: true` and `reel: true`; `probeCompanion` accepts either.
- SQLite: `Store.MigrateLegacyDb` renames `reel.db` (+ `-wal`/`-shm`) to `terminal.db` before the first connection.
- Local storage: `migrateLegacyKeys` (`store.ts`, run from `main.tsx`) moves `reel.*` keys to `terminal.*`. Old device ids (`reel-...`) keep their value.

## Testing and honesty

- Pure logic gets unit tests (Vitest next to the code as `*.test.ts`; xUnit for the server). Skip resolution, track choice, subtitle conversion, focus picking and the Jellyfin mapping already have them.
- Nothing has been verified on a real TV. Be defensive around `webapis.avplay` and other Samsung APIs: wrap calls in try/catch, tolerate missing methods, and never assume firmware behaviour.
- Do not claim something works on TV, or on arm64, until it was run. After changing `docker/Dockerfile`, build it and start the container: the native SQLite library (`libe_sqlite3.so`) must ship next to the binary.

## Do not commit

`.env`, the SQLite data (`docker/data/`, `*.db`, `*-shm`, `*-wal`), `node_modules`, `dist`, `dist-tizen`, `dist-windows`, `*.wgt`, Tizen certificates. These are in `.gitignore` except `docker/data/` and certificates: keep them out by hand.
- Streaming services + ratings: setting `streamingServices` (TMDB provider ids, admin, Settings > Streaming services; catalogue `GET /api/streaming/services`, AR). `streamingOn` (names of those services carrying a title, subscription/free only) and `letterboxdRating` (0-5) ride on discover items, watchlist items and discover detail; library cards ask `POST /api/titles/lookup` in batches (`api/title-lookup.ts`, `ui/title-lookup.ts`), library detail `GET /api/titles/{kind}/{tmdbId}` (providers, tmdbRating, letterboxdRating, originalLanguage). Cards show `CardTags` (Letterboxd average + streaming flag), never provider logos; logos only in the shared "Where to watch" block on detail pages. Add on a title with `streamingOn` asks to confirm, and the Radarr list feed leaves those films out. Server: `LetterboxdRatings.cs` resolves ratings via `letterboxd.com/tmdb/{id}/` (movie ids only; Letterboxd has no TV lookup, so series stay unrated unless the watchlist scrape has them), 1 req/s queue, backfill of the owner library daily; `Store.Titles.cs` tables `title_providers` (24 h) and `letterboxd_ratings` (14 days, missing 30 days).
- Audio at start (`player/tracks.ts` `startAudio`): the viewer's saved pick for the series, else the title's original language (TMDB `original_language` via `/api/titles`, asked only when the file has more than one audio track, 1.5 s cap), else the library preference, else the file default. Subtitles: English dialogue, CC/SDH first, unless a saved or library choice says otherwise.
