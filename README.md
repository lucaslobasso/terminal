# Terminal

<p align="center"><img src="client/public/icons/icon-192.png" width="96" alt=""></p>

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms: Web, Samsung TV, Windows](https://img.shields.io/badge/platforms-web%20%7C%20Samsung%20TV%20%7C%20Windows-lightgrey)
![Docker](https://img.shields.io/badge/server-Docker-2496ED)
![.NET 11](https://img.shields.io/badge/.NET-11-512BD4)

A light, self-hosted alternative to the Plex TV client for series, anime and movies. Terminal is a small app for the browser, Samsung TVs and Windows. It plays what your Jellyfin server already holds, with a calm interface, smart intro skipping and sensible anime defaults.

> **Unofficial.** Terminal is an independent project. It is not affiliated with or endorsed by Jellyfin, Plex, Samsung, Radarr, Sonarr or TMDB. All names belong to their owners.

**[What you get](#what-you-get) · [Requirements](#requirements) · [Install](#install) · [Configuration](#configuration) · [Using it](#using-it) · [How it works](#how-it-works) · [Troubleshooting](#troubleshooting) · [Development](#development) · [Status and limits](#status-and-limits)**

## What you get

- **Built for people who run their own media.** You own a NAS or a PC, you are comfortable with Docker, and the stock TV clients feel heavy to you.
- **Plays the file as it is.** Direct play whenever the device can, a repackage or an audio-only conversion when it cannot. Terminal builds no video transcoder of its own.
- **Three clients, one codebase.** A web app (also installable on a phone), a Samsung Tizen 5.0+ TV app and a Windows app, written in TypeScript with Preact.
- **Smart skip.** Mark the intro in one episode and Terminal finds it in the rest of the season. For each episode, in order: a mark made for that episode, then ranges Jellyfin already knows (media segments), then chapters named OP, Intro, ED or Credits, then the season template fitted to that episode's chapters. An intro that starts after a cold open is still found.
- **Made for anime.** Japanese audio with English subtitles by default, specials listed after the seasons.
- **Subtitles.** The browser renders ASS subtitles fully styled with libass (through JASSUB). On the TV, ASS is shown as clean plain-text dialogue; signs, karaoke and drawings are dropped, because 2019 TV chips are too slow for libass. Image subtitles (PGS, VobSub) are burned in by the server.
- **Per-library audio and subtitle language.** For example Japanese audio and English subtitles for your anime library. A track you pick by hand is remembered per series.
- **Jellyfin sign-in.** Profile tiles (a user without a password signs in with one press), a Quick Connect code on the TV, or name and password.
- **Actions on any item.** Mark watched or unwatched, remove from Continue Watching, keep, and (for an administrator, with Radarr or Sonarr) delete. Open them with the **⋯** button on a detail page, by holding Enter on a card, with the Tools or red key on the remote, or by right-clicking in the browser.
- **Remove what you watched, safely.** Admins can delete a movie, an episode, a season, a series or just the watched episodes. Terminal asks Radarr and Sonarr to do it, so nothing downloads again. Optional auto-remove clears watched media after a set number of days.
- **Add movies and series (admin).** Search finds titles through Radarr and Sonarr, and one press adds one with the quality profile and root folder picked in Settings and starts the search. Anime is detected (Anime genre, or Japanese animation), so Search can filter Movies, Shows and Anime, and anime series are added to Sonarr as the anime series type. With a TMDB key Search also shows what is trending this week and popular anime.
- **Choose seasons when adding a show (admin).** On a show's page, Add asks for All seasons, First season, Latest season or a hand-picked set; specials are never monitored. One-press adds from a card use the default set in Settings > Adding.
- **"Because you watched" (admin, TMDB key).** Home and Search show up to three rows of shows, anime and movies recommended from what you watched in Jellyfin (or, with no history, your favorites). Long-press a card, or use the buttons on its page, to mark it **Watched it** (seen elsewhere, which also seeds recommendations) or **Not interested**; either hides it from the recommendation and trending rows. Settings > Recommendations lists hidden titles and restores them.
- **Download progress and cancel (admin).** Titles you added show where Radarr or Sonarr is with them: looking for a release, waiting for release (with the digital, physical or cinema date), queued, downloading (percent and time left), importing, stalled or failed. A downloads list collects the queue plus titles added in the last 14 days that have no files yet. A title with no files yet can be cancelled: its downloads are removed from the download client and the title from Radarr or Sonarr, without a blocklist or exclusion, so it can be added again.
- **Detail page for titles not in the library (admin).** Synopsis, genres, runtime, rating, certification, studio or network, seasons, release date, backdrop and trailers from Radarr or Sonarr; with a TMDB key also the cast and TMDB's official trailers.
- **Trailers and recaps.** Trailers stored with the media play everywhere. YouTube trailers and short "previously on" recaps stream through the server and an optional [yt-resolver](https://github.com/lucaslobasso/yt-resolver) sidecar, on the TV too. Without any known trailer, yt-resolver searches YouTube for one.
- **Keep and hide.** Mark a movie, series or season as kept so auto-remove never touches it. Hide an entry from Continue Watching (per user); it comes back when you play it again.
- **Optional PIN gate.** A per-user PIN in front of the web app, shared with the other apps of the [transit family](#the-transit-family).
- **Works with or without the server.** Without it the web app connects straight to a Jellyfin address. Skip marks and preferences then stay on that device.

Out of scope: music, photos, live TV, plugins, cloud accounts and remote access. For remote access, use your own VPN or reverse proxy.

## Requirements

- Jellyfin 10.10 or newer, reachable from your devices. Tested end to end only against Jellyfin 12.4.0.
- Docker with Compose, for the Terminal server. You can also run the server with the .NET 11 SDK (see [Development](#development)).
- For the TV app: a Samsung TV with Tizen 5.0 or newer (2019 models and later), Developer Mode, and [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) (or Tizen Studio) on a PC. Node.js 22 to build the package.
- For the Windows app: Windows 11 with the .NET 11 Desktop Runtime and WebView2.
- A modern browser for the web app.
- Optional: Radarr and Sonarr (delete, add, progress), a TMDB API key (trending, cast), yt-resolver (trailers and recaps).

## Install

### Server (Docker)

The image is built from this repository. Clone it, then run these from the `docker/` folder:

```bash
git clone https://github.com/lucaslobasso/terminal.git
cd terminal/docker
cp .env.example .env      # then edit .env
docker compose up -d --build
```

A minimal `.env` only needs the Jellyfin address, as other devices on your network reach it (not `localhost`):

```bash
JELLYFIN_URL=http://192.168.1.10:8096
```

Open `http://<your-host>:7335` in a browser. The first sign-in asks for the address of the Terminal server; it finds Jellyfin through it. SQLite data is kept in `docker/data/`. Do not commit `.env` or that folder.

**No Jellyfin yet?** The compose file has an optional Jellyfin service behind the `jellyfin` profile:

```bash
docker compose --profile jellyfin up -d --build
```

Jellyfin then listens on port 8096. Set `JELLYFIN_URL` to `http://<your-host>:8096` and `MEDIA_PATH` to your media folder (mounted read-only), then finish Jellyfin's setup wizard and add your libraries.

### Samsung TV

Terminal is not in the Samsung store. You sideload it once; after that it updates itself from your Terminal server.

1. Put the TV in Developer Mode: open **Apps**, type `12345` on the remote, turn **Developer mode** on, enter the IP address of the PC that will run Apps2Samsung as the host PC, then restart the TV.
2. Build the package:

   ```bash
   cd client
   npm install
   npm run wgt      # builds the TV app and writes dist-tizen/Terminal.wgt (unsigned)
   ```

   If you use the [PIN gate](#pin-gate-optional), build with the same key as the server: `TRANSIT_DEVICE_KEY=<key> npm run wgt`.
3. Open Apps2Samsung, pick the TV, choose a custom `.wgt` and select `client/dist-tizen/Terminal.wgt`. Keep the default certificate and install.
4. Open Terminal on the TV, enter the address of your Terminal server (for example `192.168.1.20:7335`) and sign in.

"Author certificate not match" means an older Terminal signed with another certificate is installed: uninstall it first, then install again. To sign with your own Tizen Studio certificate instead (`npm run package:tizen`), see [`client/shells/tizen/README.md`](client/shells/tizen/README.md).

**TV updates.** The installed app is a small loader plus a copy of the interface. The server image also carries the current TV interface (served at `/tv/`). After you deploy a new server image, the TV shows **Update available** (Update now / Later) a few seconds after launch, or use **Settings → TV app → Check for updates**. Updating downloads the interface, checks it against the server's checksums, stores it on the TV and restarts the app. Reinstall with Apps2Samsung only when the app says **A new TV app is needed** (the loader or the app manifest changed).

### Windows app

A small desktop window that shows Terminal. It is only a client (WebView2): it never installs, bundles or starts a server, so the Docker container must be running.

```powershell
pwsh windows/publish.ps1    # builds dist-windows\Terminal and a zip (version from client/package.json)
pwsh windows/install.ps1    # installs to %LOCALAPPDATA%\Programs\Terminal, Start menu shortcut "Terminal"
```

- The server address is in `%LOCALAPPDATA%\Terminal\terminal.json` (`{ "server": "http://localhost:7335" }`, written once, never overwritten). Point it at another host if the container runs elsewhere. If the server does not answer, the window says so and offers Retry.
- F11 (or the player's fullscreen button) makes the window borderless over the whole screen, taskbar included. The keyboard media keys (play/pause, next, previous) control the player.
- One window at a time (a second launch brings the first forward); the tray icon has Open and Exit. Position and size are remembered.
- `"deviceKey"` in `terminal.json` lets the app skip the [PIN gate](#pin-gate-optional). `windows/install.ps1 -DeviceKey <key>` writes it. Without `-DeviceKey` the script reads `TRANSIT_DEVICE_KEY` from the `.env` file named by `$env:TRANSIT_ENV_FILE`, if set.
- `"devtools": true` in `terminal.json` turns on the context menu and F12 for debugging.

### Browser, phone and PWA

Open `http://<your-host>:7335`. The page has a web app manifest, so a phone or desktop browser can install it ("Add to Home screen" or "Install"). The layout switches to a bottom bar on narrow screens.

## Configuration

The server reads environment variables. With Docker, set them in `docker/.env`; the compose file passes them on. Each optional feature stays off while its variables are empty. Clients ask `GET /api/capabilities` what is on.

| Variable | Default | Meaning |
| --- | --- | --- |
| `JELLYFIN_URL` | required | Jellyfin address **as other devices on your network reach it**, for example `http://192.168.1.10:8096`. It is handed to the TV and web clients, so it must not be `localhost` or `127.0.0.1`. When Jellyfin runs on the same machine as Terminal, set just the port (`:8096`): clients then use whatever address they reached Terminal on, so a changing LAN IP breaks nothing. This form needs `JELLYFIN_INTERNAL_URL`. |
| `JELLYFIN_INTERNAL_URL` | `JELLYFIN_URL` | Address Terminal itself uses to reach Jellyfin, for example `http://jellyfin:8096` inside the compose network. |
| `JELLYFIN_API_KEY` | empty | A Jellyfin API key (Dashboard > API Keys). With Radarr or Sonarr it makes auto-remove available; it also refreshes the library after a delete. |
| `RADARR_URL`, `RADARR_API_KEY` | empty | Radarr address as Terminal reaches it (for example `http://radarr:7878`) and its API key. Turns on deleting and adding movies. Set both or neither. |
| `SONARR_URL`, `SONARR_API_KEY` | empty | Same for Sonarr (for example `http://sonarr:8989`). Turns on deleting episodes, seasons and series, and adding series. |
| `TMDB_API_KEY` | empty | A TMDB v3 API key or v4 read access token (themoviedb.org > Settings > API). Adds trending, popular-anime and "Because you watched" rows, plus cast and trailers on the detail page of titles not in the library, and which streaming services carry a title in Argentina (TMDB, data from JustWatch; nothing is shown when unknown), for admins; needs Radarr or Sonarr. |
| `YT_RESOLVER_URL` | empty | Address of the [yt-resolver](https://github.com/lucaslobasso/yt-resolver) sidecar. Turns on trailers and recaps. |
| `YT_RESOLVER_TOKEN` | empty | Shared secret sent to yt-resolver as `X-Resolver-Token`, if it requires one. |
| `UNMANIC_URL` | empty | Address of [Unmanic](https://github.com/Unmanic/unmanic), e.g. `http://unmanic:8888`. Turns on the transcode status (`/api/transcode/{id}`). |
| `TRANSCODE_TARGET_CODEC` | `hevc` | Video codec Unmanic produces; a file with it counts as transcoded. |
| `TRANSIT_SECRET` | empty (gate off) | Any long random string. Turns on the [PIN gate](#pin-gate-optional). The same value in every transit app. |
| `TRANSIT_DEVICE_KEY` | empty | Key that the installed TV and Windows apps send to skip the PIN. |
| `TRANSIT_USERS` | `/transit/users.json` | Path of the shared PIN users file. The compose file mounts `docker/transit/` at `/transit`. |
| `MEDIA_PATH` | `./media` | Only with the `jellyfin` profile: host folder with your media, mounted read-only into the bundled Jellyfin. |
| `TERMINAL_PORT` | `7335` | Port the server listens on. Fixed in the image. |
| `TERMINAL_DATA` | see note | Folder for the SQLite database. Fixed to `/data` in the image. |
| `TERMINAL_WEB` | see note | Folder with the built web client. Fixed to `/app/wwwroot` in the image. Without it the server serves only its API. |

The old `REEL_PORT`, `REEL_DATA` and `REEL_WEB` names (from before Terminal was renamed) are still read when the `TERMINAL_*` ones are not set. They are deprecated. On first start the server also renames an old `reel.db` in the data folder to `terminal.db`, and it still accepts the old `X-Reel-Token` header.

### PIN gate (optional)

With `TRANSIT_SECRET` set, the web app asks for a per-user PIN (4 to 8 digits) before it shows anything. The users are shared with the other transit apps through one `users.json` in the `/transit` volume, and the sign-in is remembered per browser. Without the secret nothing changes. It sits on top of Jellyfin's own sign-in: the PIN gets you into Terminal, then Terminal signs you in to Jellyfin as before.

Create the first user (the PIN is read from stdin). `--jellyfin-user` maps them to a Jellyfin profile:

```bash
printf '1234\n' | docker exec -i terminal /app/terminal-server --transit-set-pin alice --jellyfin-user alice
```

- **Jellyfin profile.** A PIN user with a Jellyfin user is signed in to that profile when the browser has no Jellyfin session yet (the profile's password is still asked for if it has one). When a different PIN user signs in on a browser that still holds another profile's session, that session is dropped. "Switch user" stays free to pick any profile.
- **TV and Windows app.** They skip the PIN with a device key: `TRANSIT_DEVICE_KEY` on the server, the same key in the TV package (`TRANSIT_DEVICE_KEY=<key> npm run wgt`, then reinstall once with Apps2Samsung) and in `terminal.json` on Windows (`windows/install.ps1 -DeviceKey <key>`).
- Manage users in **Settings** (Account, Users) or with the CLI: `--transit-set-pin`, `--transit-delete-user <name>` and `--transit-list-users`.

## Using it

**Remote keys**

| Key | Action |
| --- | --- |
| Arrows | Move focus |
| Enter | Select; hold it on a card to open its actions |
| Tools / red key | Actions of the focused item |
| Back | Go back (leaves the app from the first screen) |
| Play / Pause | Play or pause |
| Rewind / Fast forward | Jump 30 seconds back or forward |
| Previous / Next | Previous or next episode |

In the browser the same keys work on a keyboard. Space plays and pauses, Backspace goes back, the context-menu key or a right-click opens an item's actions, and the mouse moves the focus. **Alt+L** opens search (the magnifier at the top right), or focuses and selects the search text when search is already open; it works while typing too.

On the trailer screen, Left and Right skip 10 seconds (when the stream allows it) and Up and Down (or Previous and Next) switch between trailers.

**Mark an intro or credits**

1. Open any episode and start playback.
2. At the start of the intro, choose **Mark intro** (the flag button in the player controls). The button turns amber and its caption changes to **Intro ends here**. Credits use the chequered-flag button.
3. At the end of the intro, choose **Intro ends here**. Back cancels.
4. If the season already has a mark, Terminal asks whether to save it for **This episode only** or the **Whole season**.

Credits work the same way with **Mark credits** and **Credits end here**. The intro is measured from the start of the episode and the credits from its end, so the same mark fits episodes of different lengths. A **Skip** button then appears in the other episodes.

**Audio and subtitle language per library**

Open **Settings** (the gear in the side rail, or the bottom bar on a phone) and use the **Audio** and **Subtitles** buttons next to each library to cycle through the options. The choice is saved per library. With the Terminal server it is shared by all your devices.

**Removing media**

Jellyfin should mount your media **read-only**; Radarr (movies) and Sonarr (TV) own the files. So Terminal never deletes a file itself. It finds the item in Radarr or Sonarr by its TMDB, TVDB or IMDb id and asks that app to remove it, in a way that stops it from coming back:

| What | Terminal asks |
| --- | --- |
| A movie | Radarr deletes the movie and its files and adds an import exclusion. |
| An episode, a season, or the episodes you watched | Sonarr deletes the episode files and unmonitors those episodes. A file that also holds an unwatched episode is kept when deleting watched episodes. |
| A series | Sonarr deletes the series and its files and adds an import list exclusion. |

Afterwards Terminal asks Jellyfin to rescan its libraries, and records the removal in a log that admins can read. Only Jellyfin administrators can delete. Items Radarr or Sonarr do not manage cannot be deleted from Terminal.

**Auto-remove** (needs `JELLYFIN_API_KEY` plus Radarr or Sonarr) runs once a day, first about two minutes after start. It is **off by default**: an admin picks the owner (the Jellyfin user whose watch history counts), the number of days (default 7), checks the preview of pending removals, and then turns it on. A played movie or episode is removed once its last play is older than that many days, unless it is kept (the item, its season or its series) or any user is partway through it.

## How it works

```
 Samsung TV app ──┐
 Windows app ─────┼──> MediaApi ──> Jellyfin adapter ──> Jellyfin
 Web app ─────────┘   (own interface)                        ^
        │                                                    │
        │ skip marks, preferences, delete/add, trailers      │
        └──────> Terminal server (SQLite) ──> Radarr, Sonarr, TMDB, yt-resolver
                                                             │
 Video streams go straight from Jellyfin to the device ──────┘
```

- **MediaApi.** The app never talks to Jellyfin directly. It talks to its own small, backend-neutral interface in [`client/src/api/types.ts`](client/src/api/types.ts). Today the only implementation is a Jellyfin adapter.
- **Terminal server.** A small .NET 11 Native AOT minimal API with SQLite (called the companion in the code). It serves the web app and stores what Jellyfin has no place for: skip marks, per-library audio and subtitle preferences, kept and hidden items, and global settings. Optionally it talks to Radarr, Sonarr, TMDB and yt-resolver. Port 7335 by default. Library video never passes through it; only trailer and recap streams do.
- **Playback.** The client sends Jellyfin a profile of what the device can play. Jellyfin direct plays, remuxes (repackages without re-encoding) or converts only the audio when it can. If a file's video cannot be decoded on the device, Jellyfin's transcoder takes over and the player shows a "Transcoding" badge.
- **Windows app.** A WebView2 shell around the same web client, served by the Docker server.

## Troubleshooting

- **The TV sends its errors to the server log:** `docker logs terminal | grep tvlog`.
- **A TV update does not start.** If there is no first screen within 10 seconds, or an error before it, the app restarts on the previous version and says so; it does not offer that version again on its own (a manual check still does). **Settings → TV app → Use bundled version** drops downloaded updates.
- **"Author certificate not match" on install.** Uninstall the old Terminal from the TV, then install again.
- **A TV or the Windows app gets 401 errors.** The PIN gate is on and the device has no key, or the wrong one. Build the TV package and install the Windows app with the server's `TRANSIT_DEVICE_KEY`.
- **Clients cannot reach Jellyfin.** `JELLYFIN_URL` is handed to the clients, so it must be an address they can reach (not `localhost`). Use `JELLYFIN_INTERNAL_URL` for the address the server itself uses.
- **The server refuses to start after an upgrade from Reel.** The old database files are still in use. Stop the old container first, then start the new one.
- **The Windows window says the server does not answer.** Check that the container is running and that `server` in `terminal.json` is right, then choose Retry.

## Update

```bash
git pull
cd docker
docker compose up -d --build
```

TVs then offer the new interface themselves (see [TV updates](#samsung-tv)). Rebuild the Windows app with `windows/publish.ps1` and run `windows/install.ps1` again; it keeps your `terminal.json`. If you renamed from Reel, run `docker compose down` with the old compose file first (the service is now `terminal`), or remove the old `reel` container by hand.

## Uninstall

- **Server:** `docker compose down` in `docker/`, then delete `docker/data/` (and `docker/transit/` if no other app uses it).
- **TV:** remove the app from the TV's app list in Developer Mode.
- **Windows:** `pwsh windows/install.ps1 -Uninstall`. It keeps `terminal.json`, the window position and the WebView2 cache in `%LOCALAPPDATA%\Terminal`; delete that folder to remove them too.

## Development

Client (Node.js, in `client/`):

```bash
npm ci
npm run dev            # Vite dev server on http://localhost:5173 (add ?mock=1 for made-up data, no server)
npm test               # unit tests (Vitest)
npm run typecheck      # tsc --noEmit
npm run build          # type check and web build into dist/
npm run build:tizen    # TV build into dist-tizen/app/, with a compatibility guard
npm run wgt            # build:tizen, then an unsigned dist-tizen/Terminal.wgt
npm run package:tizen  # build:tizen, then sign into dist-tizen/Terminal.wgt
```

Server (.NET 11 SDK, in `server/`):

```bash
dotnet test
JELLYFIN_URL=http://192.168.1.10:8096 dotnet run --project Terminal.Server    # PowerShell: $env:JELLYFIN_URL = "..."
```

`server/nuget.config` pins package restore to nuget.org. Without `TERMINAL_WEB` pointing at a built client (`client/dist`), the server serves only its API. To publish the Native AOT binary you also need a C++ toolchain. The `docker/Dockerfile` does the whole build, including the web client.

Windows app (repo root): `dotnet build windows/Terminal.Windows -c Release`.

[`CLAUDE.md`](CLAUDE.md) is the contributor guide: conventions, the Tizen 5.0 constraints that the code follows, and how the shared transit-ui files are vendored (never edit `client/src/ui/transit/`).

```
client/                 TypeScript + Preact + Vite
  src/api/              MediaApi (types.ts), Jellyfin adapter, server client
  src/player/           playback, subtitles, track choice, smart skip
  src/ui/               app shell, focus navigation, screens
  shells/tizen/         Samsung TV packaging (own README)
windows/
  Terminal.Windows/     WinForms + WebView2 client (no server), install.ps1, publish.ps1
server/
  Terminal.Server/      the Terminal server (.NET 11 Native AOT, SQLite)
  Terminal.Server.Tests/  API and logic tests (upstreams faked, nothing real is called)
docker/                 Dockerfile, compose.yaml, .env.example
```

## Status and limits

- **Early version, v0.1.0.** Unit tests cover the logic.
- **Not run on a real TV.** The Tizen app builds and passes an automated Chromium 63 check (Chromium 63 is the engine of Tizen 5.0). The TV player (`webapis.avplay`) is untested on hardware. Expect rough edges and please report them.
- **Docker image: amd64 only verified.** It builds and runs on x64. The arm64 build, for ARM NAS boxes, is untested.
- **Not in the Samsung store.** TVs need Developer Mode sideloading, and the certificate expires.
- **Samsung TVs since 2018 do not decode DTS or TrueHD.** The server converts that audio.
- **10-bit H.264 and, on 2019 TVs, AV1** need the server's video transcode.
- **ASS on the TV is plain text.** Signs, karaoke and drawings are dropped.
- **Deleting and auto-remove are tested against faked Radarr, Sonarr and Jellyfin only.** They have not been run against a live stack yet; check the pending-removals preview before you turn auto-remove on.
- **Planned:** Terminal's own lightweight server behind the same `MediaApi`, replacing Jellyfin; validation on real Samsung TVs; a Samsung store release.

## The transit family

Four self-hosted apps that share one look ([transit-ui](https://github.com/lucaslobasso/transit-ui)), one PIN gate and the same
clients: a Samsung TV (Tizen) app, a Windows app and the browser.

| App | What it plays | Port |
| --- | --- | --- |
| [Terminal](https://github.com/lucaslobasso/terminal) | Series, anime and movies from Jellyfin | 7335 |
| [Tube](https://github.com/lucaslobasso/tube) | YouTube Music | 7336 |
| [Line](https://github.com/lucaslobasso/line) | Manga (Suwayomi sources) and PDF/EPUB/CBZ books | 7337 |
| [Route](https://github.com/lucaslobasso/route) | Your own folders: raw files and a player | 7338 |

## License

MIT, see [LICENSE](LICENSE). Bundles Fira Code (SIL Open Font License 1.1, see `client/src/ui/transit/fonts/OFL.txt`).
