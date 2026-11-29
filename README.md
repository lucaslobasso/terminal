# Terminal

A lightweight, self-hosted alternative to Plex for series, anime and movies. Terminal is a small app for the browser and for Samsung TVs. It plays what your Jellyfin server already holds, with a calm interface, smart intro skipping and sensible anime defaults.

- **For people who run their own media.** You own a NAS or a PC, you are comfortable with Docker, and the Plex and Jellyfin TV clients feel heavy to you.
- **Plays the file as it is.** Direct play whenever the device can, a repackage or an audio-only conversion when it cannot. Terminal builds no video transcoder of its own.
- **Skips intros once, everywhere.** Mark the intro in one episode and Terminal finds it in the rest of the season.
- **Made for anime.** Japanese audio with English subtitles by default, styled subtitles in the browser, specials after the seasons.

> **Status: early version (v0.1.0).** Unit tests cover the logic. The Tizen app builds and passes an automated Chromium 63 compatibility check, but it has not been run on a real TV yet. The Docker image builds (linux-musl-x64, about 32 MB) and runs next to Jellyfin 12.4.0; the arm64 build is untested. See [Status and limits](#status-and-limits).

**[Features](#features) · [How it works](#how-it-works) · [Requirements](#requirements) · [Quick start](#quick-start) · [TV app](#samsung-tv) · [Using it](#using-it) · [Removing media](#removing-media) · [Development](#development) · [Layout](#project-layout) · [Status and limits](#status-and-limits) · [Roadmap](#roadmap)**

## Features

- **Two shells, one codebase.** A web app and a Samsung Tizen 5.0+ TV app, both written in TypeScript with Preact.
- **Smart skip.** For each episode, in order: a mark made for that episode, then ranges Jellyfin already knows (media segments), then chapters named OP, Intro, ED or Credits, then the season template fitted to that episode's chapters. An intro that starts after a cold open is still found.
- **Subtitles.** The browser renders ASS subtitles fully styled with libass (through JASSUB). On the TV, ASS is shown as clean plain-text dialogue; signs, karaoke and drawings are dropped, because 2019 TV chips are too slow for libass. Image subtitles (PGS, VobSub) are burned in by the server.
- **Per-library audio and subtitle language.** For example Japanese audio and English subtitles for your anime library. A track you pick by hand is remembered per series.
- **Specials** are listed after the regular seasons.
- **Jellyfin sign-in.** Profile tiles (a user without a password signs in with one press), a Quick Connect code on the TV, or name and password.
- **Actions on any item.** Mark watched or unwatched, remove from Continue Watching, and (for an administrator, with the companion and Radarr/Sonarr) keep or delete. Open them with the **⋯** button on a detail page, by holding Enter on a card, with the Tools or red key on the remote, or by right-clicking in the browser.
- **Remove what you watched, safely.** Admins can delete a movie, an episode, a season, a series or just the watched episodes. Terminal asks Radarr and Sonarr to do it, so nothing downloads again. Optional auto-remove (in **Settings**) clears watched media after a set number of days (default 7); it is off until an admin turns it on. See [Removing media](#removing-media).
- **Add movies/series to Radarr/Sonarr with saved defaults (admin).** Search finds titles through Radarr and Sonarr, and one press adds one with the quality profile and root folder picked in **Settings** and starts the search, so no separate Seerr is needed. Anime is detected (Anime genre, or Japanese animation) so Search can filter Movies, Shows and Anime, and anime series are added to Sonarr as the anime series type. With `TMDB_API_KEY` Search also shows what is trending this week and popular anime.
- **Download progress and cancel (admin).** Titles you added show where Radarr/Sonarr is with them: looking for a release, waiting for release (with the digital, physical or cinema date), queued, downloading (percent and time left), importing, stalled or failed. A downloads list collects everything in the queue plus titles added in the last 14 days that have no files yet. A title that has no files yet can be cancelled: its downloads are removed from the download client and the title from Radarr/Sonarr, without a blocklist or exclusion, so it can be added again.
- **Detail page for titles not in the library (admin).** Synopsis, genres, runtime, rating, certification, studio or network, seasons, release date, backdrop and trailers from Radarr/Sonarr; with `TMDB_API_KEY` also the cast and TMDB's official trailers. Without any known trailer, yt-resolver searches YouTube for one, and series get "previously on" recaps too.
- **Keep and hide.** Mark a movie, series or season as kept so auto-remove never touches it. Hide an entry from Continue Watching (per user); it comes back when you play it again.
- **Trailers and recaps.** Trailers stored with the media play everywhere; YouTube trailers from Jellyfin's metadata and short "previously on" recaps stream through the companion and an optional yt-resolver sidecar, on the TV too.
- **Works with or without the companion.** Without it the app connects straight to a Jellyfin address. Skip marks and preferences then stay on that device.

### Out of scope

Music, photos, live TV, plugins, cloud accounts and remote access. For remote access, use your own VPN or reverse proxy.

## How it works

```
 Samsung TV app ──┐
                  ├──> MediaApi ──> Jellyfin adapter ──> Jellyfin 10.10+
 Web app ─────────┘      (own interface)                     │
        │                                                    │
        │  skip marks, audio/subtitle preferences            │
        └──────────> Terminal companion (SQLite)                 │
                                                             │
 Video streams go straight from Jellyfin to the device <─────┘
```

- **MediaApi.** The app never talks to Jellyfin directly. It talks to its own small, backend-neutral interface in [`client/src/api/types.ts`](client/src/api/types.ts). Today the only implementation is a Jellyfin adapter.
- **Companion.** A tiny .NET 11 Native AOT minimal API with SQLite. It serves the web app and stores what Jellyfin has no place for: skip marks, per-library audio and subtitle preferences, kept and hidden items, and global settings. Optionally it talks to Radarr, Sonarr and a yt-resolver sidecar for deleting media, trailers and recaps. Port 7335 by default. Library video never passes through it; only trailer and recap streams do.
- **Playback.** The client sends Jellyfin a profile of what the device can play. Jellyfin direct plays, remuxes (repackages without re-encoding) or converts only the audio when it can. If a file's video cannot be decoded on the device, Jellyfin's transcoder takes over and the player shows a "Transcoding" badge.
- **Later.** The plan is to replace Jellyfin with Terminal's own lightweight server that implements the same `MediaApi`, without rewriting the app. The companion is the seed of that server.

## Requirements

- Jellyfin 10.10 or newer, reachable from your devices. Tested end to end only against Jellyfin 12.4.0.
- Docker with Compose, for the companion. You can also run the companion with the .NET 11 SDK (see [Development](#development)).
- For the TV app: a Samsung TV with Tizen 5.0 or newer (2019 models and later), Developer Mode, and [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) (or Tizen Studio) on a PC.
- A modern browser for the web app.

## Quick start

Run these from the `docker/` folder.

```bash
cd docker
cp .env.example .env      # then edit .env
docker compose up -d --build
```

Open `http://<your-host>:7335` in a browser. The first sign-in asks for the address of the Terminal companion; it finds Jellyfin through it.

Settings in `docker/.env`:

| Variable | Required | Meaning |
| --- | --- | --- |
| `JELLYFIN_URL` | yes | Jellyfin address **as other devices on your network reach it**, for example `http://192.168.1.10:8096`. It is handed to the TV and web clients, so it must not be `localhost` or `127.0.0.1`. When Jellyfin runs on the same machine as Terminal, set just the port (`:8096`): clients then use whatever address they reached Terminal on, so a changing LAN IP breaks nothing. This form needs `JELLYFIN_INTERNAL_URL`. |
| `JELLYFIN_INTERNAL_URL` | no | Address Terminal itself uses to reach Jellyfin, for example `http://jellyfin:8096` inside the compose network. Defaults to `JELLYFIN_URL`. |
| `RADARR_URL`, `RADARR_API_KEY` | no | Radarr address as Terminal reaches it (e.g. `http://radarr:7878`) and its API key. Turns on deleting and adding movies. Set both or neither. |
| `SONARR_URL`, `SONARR_API_KEY` | no | Same for Sonarr (e.g. `http://sonarr:8989`). Turns on deleting episodes, seasons and series, and adding series. |
| `TMDB_API_KEY` | no | A TMDB v3 API key or v4 read access token (themoviedb.org > Settings > API). Adds trending and popular-anime rows on Search, plus cast and trailers on the detail page of titles not in the library, for admins; needs Radarr or Sonarr. |
| `JELLYFIN_API_KEY` | no | A Jellyfin API key (Dashboard > API Keys). With Radarr or Sonarr it makes auto-remove available; it also refreshes the library after a delete. |
| `YT_RESOLVER_URL` | no | Address of the yt-resolver sidecar. Turns on trailers and recaps. |
| `YT_RESOLVER_TOKEN` | no | Shared secret sent to yt-resolver as `X-Resolver-Token`, if it requires one. |
| `MEDIA_PATH` | only with the `jellyfin` profile | Host folder with your media, mounted read-only into the bundled Jellyfin. |

Each optional feature stays off while its variables are empty. Clients ask `GET /api/capabilities` what is on.

The image fixes `TERMINAL_PORT=7335`, `TERMINAL_DATA=/data` and `TERMINAL_WEB=/app/wwwroot`. The compose file keeps the SQLite data in `docker/data/`. Do not commit `.env` or that folder.

**Coming from Reel?** Terminal was called Reel before, and an existing setup keeps working:

- The old `REEL_PORT`, `REEL_DATA` and `REEL_WEB` variables are still read when the `TERMINAL_*` ones are not set. They are deprecated; rename them when you can.
- On first start the server renames `reel.db` (and its `-wal`/`-shm` files) in the data folder to `terminal.db`. Stop the old container first; if the files are still in use, the server refuses to start rather than begin with an empty database.
- Browsers and TVs move their saved sign-in, device id and track choices (`reel.*` in local storage) to `terminal.*` on the next start.
- The server still accepts the old `X-Reel-Token` header and still answers `reel: true` in `/api/config`, so an older client keeps working against a new server and the other way round.
- In `docker/compose.yaml` the service is now `terminal`. Run `docker compose down` with the old file before `up` with the new one, or remove the old `reel` container by hand.

**No Jellyfin yet?** The compose file has an optional Jellyfin service, behind the `jellyfin` profile:

```bash
docker compose --profile jellyfin up -d --build
```

Jellyfin then listens on port 8096. Set `JELLYFIN_URL` to `http://<your-host>:8096` and `MEDIA_PATH` to your media folder, then finish Jellyfin's setup wizard and add your libraries.

## PIN gate (optional)

With `TRANSIT_SECRET` set (any long random string), the web app asks for a per-user PIN (4 to 8 digits) before it shows anything. The users are shared with the other transit apps (Tube, Line, Route) through one `users.json` in the `/transit` volume (`docker/transit/` here), and the sign-in is remembered per browser. Without the secret nothing changes. It sits on top of Jellyfin's own sign-in: the PIN gets you into Terminal, then Terminal signs you in to Jellyfin as before.

```bash
# the first user (the PIN is read from stdin); --jellyfin-user maps them to a Jellyfin profile
printf '1234
' | docker exec -i terminal /app/terminal-server --transit-set-pin kai --jellyfin-user kaiman
```

- **Jellyfin profile.** A PIN user with a Jellyfin user is signed in to that profile when the browser has no Jellyfin session yet (the profile's password is still asked for if it has one). When a different PIN user signs in on a browser that still holds another profile's session, that session is dropped. "Switch user" stays free to pick any profile.
- **TV and Windows app.** They skip the PIN with a device key, `TRANSIT_DEVICE_KEY` on the server. Build the TV package with the same key (`TRANSIT_DEVICE_KEY=<key> npm run wgt`, reinstall once with Apps2Samsung); `windows/install.ps1 -DeviceKey <key>` (or the key in `personal-arr/.env`) writes `deviceKey` to `terminal.json`.
- Users and PINs are managed in Settings (Account, Users) or with the CLI above (`--transit-delete-user`, `--transit-list-users`).

## Samsung TV

Terminal is not in the Samsung store. You sideload it once; after that it updates itself from your Terminal server.

**Install (first time)**

1. Put the TV in Developer Mode: open **Apps**, type `12345` on the remote, turn **Developer mode** on, enter the IP address of the PC that will run Apps2Samsung as the host PC, then restart the TV.
2. Build the package:

   ```bash
   cd client
   npm install
   npm run wgt      # builds the TV app and writes dist-tizen/Terminal.wgt (unsigned)
   ```

3. Open [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung), pick the TV, choose a custom `.wgt` and select `client/dist-tizen/Terminal.wgt`. Keep the default certificate and install.
4. Open Terminal on the TV, enter the address of your Terminal server (for example `192.168.1.10:7335`) and sign in.

"Author certificate not match" means an older Terminal signed with another certificate is installed: uninstall it first, then install again.

**Updates**

The installed app is a small loader plus a copy of the interface. The server image also carries the current TV interface (served at `/tv/`). After you deploy a new server image, the TV shows **Update available** (Update now / Later) a few seconds after launch, or use **Settings → TV app → Check for updates**. Updating downloads the interface, checks it against the server's checksums, stores it on the TV and restarts the app; later launches start it from the TV without waiting for the network.

Reinstall with Apps2Samsung only when the app says **A new TV app is needed** (the loader or the app manifest changed).

**Troubleshooting**

- The TV sends its errors to the server log: `docker logs terminal | grep tvlog`.
- If an update does not start (no first screen within 10 seconds, or an error before it), the app restarts on the previous version and says so; it does not offer that version again on its own (a manual check still does). **Settings → TV app → Use bundled version** drops downloaded updates.
- Signing with your own Tizen Studio certificate instead (`npm run package:tizen`), setup and debugging are described in [`client/shells/tizen/README.md`](client/shells/tizen/README.md).

This has not been tried on a real TV yet. Expect rough edges and please report them.

## Windows app

A small desktop window for Windows 11 that shows Terminal. It is only a client of the Terminal Docker server (WebView2): it never installs, bundles or starts a server, so the container must be running. It needs the .NET 11 Desktop Runtime and WebView2 (both standard on Windows 11).

```powershell
pwsh windows/publish.ps1    # builds dist-windows\Terminal and a zip (version from client/package.json)
pwsh windows/install.ps1    # installs to %LOCALAPPDATA%\Programs\Terminal, Start menu shortcut "Terminal"
pwsh windows/install.ps1 -Uninstall
```

- The server address is in `%LOCALAPPDATA%\Terminal	erminal.json` (`{ "server": "http://localhost:7335" }`, written once, never overwritten). Point it at another host if the container runs elsewhere. If the server does not answer, the window says so and offers Retry.
- F11 (or the player's fullscreen button) makes the window borderless over the whole screen, taskbar included. The keyboard media keys (play/pause, next, previous) control the player.
- One window at a time (a second launch brings the first forward); the tray icon has Open and Exit. Position and size are remembered.
- `"deviceKey"` in `terminal.json` (written by `install.ps1`) lets the app skip the [PIN gate](#pin-gate-optional).
- `"devtools": true` in `terminal.json` turns on the context menu and F12 for debugging.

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

On the trailer screen, Left / Right skip 10 seconds (when the stream allows it) and Up / Down (or Previous / Next) switch between trailers.

**Mark an intro or credits**

1. Open any episode and start playback.
2. At the start of the intro, choose **Mark intro** (the flag button in the player controls). The button turns amber and its caption changes to **Intro ends here**. Credits use the chequered-flag button.
3. At the end of the intro, choose **Intro ends here**. Back cancels.
4. If the season already has a mark, Terminal asks whether to save it for **This episode only** or the **Whole season**.

Credits work the same way with **Mark credits** and **Credits end here**. The intro is measured from the start of the episode and the credits from its end, so the same mark fits episodes of different lengths. A **Skip** button then appears in the other episodes.

**Audio and subtitle language per library**

Open **Settings** (the gear in the side rail, or the bottom bar on a phone) and use the **Audio** and **Subtitles** buttons next to each library to cycle through the options. The choice is saved per library. With the companion it is shared by all your devices.

## Removing media

Jellyfin should mount your media **read-only**; Radarr (movies) and Sonarr (TV) own the files. So Terminal never deletes a file itself. It finds the item in Radarr or Sonarr by its TMDB, TVDB or IMDb id and asks that app to remove it, in a way that stops it from coming back:

| What | Terminal asks |
| --- | --- |
| A movie | Radarr deletes the movie and its files and adds an import exclusion. |
| An episode, a season, or the episodes you watched | Sonarr deletes the episode files and unmonitors those episodes. A file that also holds an unwatched episode is kept when deleting watched episodes. |
| A series | Sonarr deletes the series and its files and adds an import list exclusion. |

Afterwards Terminal asks Jellyfin to rescan its libraries, and records the removal in a log that admins can read. Only Jellyfin administrators can delete. Items Radarr or Sonarr do not manage cannot be deleted from Terminal.

**Auto-remove** (needs `JELLYFIN_API_KEY` plus Radarr or Sonarr) runs once a day, first about two minutes after start. It is **off by default**: an admin picks the owner (the Jellyfin user whose watch history counts), the number of days (default 7), checks the preview of pending removals, and then turns it on. A played movie or episode is removed once its last play is older than that many days, unless it is kept (the item, its season or its series) or any user is partway through it.

## Development

Client (Node.js, in `client/`):

```bash
npm install
npm run dev            # Vite dev server on http://localhost:5173 (add ?mock=1 for made-up data, no server)
npm test               # unit tests (Vitest)
npm run typecheck      # tsc --noEmit
npm run build          # type check and web build into dist/
npm run build:tizen    # TV build into dist-tizen/app/, with a compatibility guard
npm run package:tizen  # build, then sign into dist-tizen/Terminal.wgt
```

Companion (.NET 11 SDK, in `server/`):

```bash
dotnet test
JELLYFIN_URL=http://192.168.1.10:8096 dotnet run --project Terminal.Server    # PowerShell: $env:JELLYFIN_URL = "..."
```

`server/nuget.config` pins package restore to nuget.org. Without `TERMINAL_WEB` pointing at a built client (`client/dist`), the companion serves only its API. To publish the Native AOT binary you also need a C++ toolchain. The `docker/Dockerfile` does the whole build, including the web client.

[`CLAUDE.md`](CLAUDE.md) lists the conventions and the Tizen 5.0 constraints that the code follows.

## Project layout

```
client/                 TypeScript + Preact + Vite
  src/api/              MediaApi (types.ts), Jellyfin adapter, companion client
  src/player/           playback, subtitles, track choice, smart skip
  src/ui/               app shell, focus navigation, screens
  shells/tizen/         Samsung TV packaging (own README)
windows/
  Terminal.Windows/     WinForms + WebView2 client (no server), install.ps1, publish.ps1
server/
  Terminal.Server/      the companion (.NET 11 Native AOT, SQLite)
  Terminal.Server.Tests/  API and logic tests (upstreams faked, nothing real is called)
docker/                 Dockerfile, compose.yaml, .env.example
```

## Status and limits

- **Early version, v0.1.0.** Unit tests cover the logic.
- **Not run on a real TV.** The Tizen app builds and passes an automated Chromium 63 check (Chromium 63 is the engine of Tizen 5.0). The TV player (`webapis.avplay`) is untested on hardware.
- **Docker image: amd64 only verified.** It builds and runs on x64 (Docker Desktop on Windows). The arm64 build, for ARM NAS boxes, is untested.
- **Not in the Samsung store.** TVs need Developer Mode sideloading, and the certificate expires.
- **Samsung TVs since 2018 do not decode DTS or TrueHD.** The server converts that audio.
- **10-bit H.264 and, on 2019 TVs, AV1** need the server's video transcode.
- **ASS on the TV is plain text.** Signs, karaoke and drawings are dropped.
- **Deleting and auto-remove are tested against faked Radarr, Sonarr and Jellyfin only.** They have not been run against a live stack yet; check the pending-removals preview before you turn auto-remove on.

## Roadmap

- Terminal's own lightweight server behind the same `MediaApi`, replacing Jellyfin.
- Validation on real Samsung TVs.
- A Samsung store release.
