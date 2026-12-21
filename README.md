# Terminal

<p align="center"><img src="client/public/icons/icon-192.png" width="96" alt=""></p>

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/lucaslobasso/terminal)](https://github.com/lucaslobasso/terminal/releases/latest)
![Platforms: Web, Samsung TV, Windows](https://img.shields.io/badge/platforms-web%20%7C%20Samsung%20TV%20%7C%20Windows-lightgrey)
![Docker](https://img.shields.io/badge/server-Docker-2496ED)
![.NET 11](https://img.shields.io/badge/.NET-11-512BD4)

<p align="center"><img src="docs/screenshots/home.webp" alt="Terminal's home screen: a Continue watching billboard and rows of posters"></p>

A light, self-hosted alternative to the Plex TV client for series, anime and movies. Terminal plays what your Jellyfin server already holds, in the browser, on Samsung TVs and on Windows, with a calm interface, smart intro skipping, ratings, and one-press adding through Radarr and Sonarr.

> **Unofficial.** Terminal is an independent project. It is not affiliated with or endorsed by Jellyfin, Plex, Samsung, Radarr, Sonarr, TMDB, Letterboxd, JustWatch or Unmanic. All names belong to their owners.

**[What you get](#what-you-get) · [Requirements](#requirements) · [Install](#install) · [Configuration](#configuration) · [Settings](#settings) · [How it looks](#how-it-looks) · [Using it](#using-it) · [Update](#update) · [How it works](#how-it-works) · [Troubleshooting](#troubleshooting) · [Uninstall](#uninstall) · [Contributing](#contributing) · [License](#license)**

## What you get

**Watching**

- **Plays the file as it is.** Direct play whenever the device can, a repackage (remux) or an audio-only conversion when it cannot. Jellyfin's video transcode is only the fallback, and the player says so with a "Transcoding" badge.
- **Three clients, one codebase.** A web app (installable on a phone), a Samsung Tizen 5.0+ TV app that updates itself from your server, and a small Windows app.
- **Smart skip.** Mark the intro (or credits) in one episode and Terminal finds it in the rest of the season. Per episode, in order: a mark made for that episode, ranges Jellyfin already knows (media segments), chapters named OP, Intro, ED or Credits, then the season mark fitted to that episode's chapters.
- **Sensible languages.** The player starts on the title's original language when the file has more than one audio track (from TMDB), and on English dialogue subtitles with CC/SDH first. Per-library defaults in Settings and a track you pick by hand (remembered per series) win over that.
- **Subtitles done properly.** The browser renders ASS subtitles fully styled with libass (JASSUB). The TV shows ASS as clean plain-text dialogue, because 2019 TV chips are too slow for libass. Image subtitles (PGS, VobSub) are burned in by Jellyfin.
- **Chapters and remote-friendly controls.** A segmented seek bar, a chapter list, Channel Up/Down for the next or previous chapter, exact 10-second jumps, Next episode.
- **Trailers and recaps.** Trailers stored with the media play everywhere. YouTube trailers and short "previously on" recaps stream through the server and an optional [yt-resolver](https://github.com/lucaslobasso/yt-resolver) sidecar, on the TV too.

**Browsing**

- **Home.** A billboard of what you are watching, Continue watching, and the newest titles of each library.
- **Libraries.** Poster grids sorted by Recently added (default), A-Z, Release date or Rating.
- **Ratings on every poster.** The Letterboxd average for films, otherwise TMDB's score. Detail pages show both, plus where the title streams (TMDB, data from JustWatch).
- **Search.** Movies, Shows and Anime tabs; one grid with library matches first and titles you can add after them. With no query it shows what is trending this week (or popular anime).
- **Watchlist.** Your Letterboxd watchlist as a grid, with the same sorts, and one-press Add.
- **Queue.** What Radarr and Sonarr are working on: downloading (percent and time left), waiting for release (with the date), searching, importing, stalled or failed, with filter chips per status.
- **Transcode status.** If you run [Unmanic](https://github.com/Unmanic/unmanic), detail pages say whether a file is transcoded, queued or being worked on, and shows count "Transcoded x / y episodes".

**Managing (administrators)**

- **Add movies and series in one press.** From Search, the Watchlist or a title's page, through Radarr or Sonarr, with the quality profile, folder and seasons picked once in Settings. Anime series are added to Sonarr with the anime series type. On a show, **Choose seasons** picks All, First, Latest or a hand-picked set.
- **Cancel** a title that has no files yet: its downloads and its Radarr/Sonarr entry go, without a blocklist, so it can be added again.
- **Delete safely.** A movie, an episode, a season, a series or just the watched episodes. Terminal never touches files: it asks Radarr or Sonarr to delete them and to not download them again.
- **Auto-remove** watched media after a number of days (off until you turn it on, with a preview of what is due).
- **Keep and hide.** Keep a title so auto-remove never touches it; hide an entry from Continue watching (per user).
- **Library refresh.** A Refresh button on library pages starts a Jellyfin library scan and shows its progress.
- **Letterboxd sync.** Your Letterboxd diary marks films as played in Jellyfin (on the date you watched them), your ratings and reviews show on movie pages, the watchlist becomes the Watchlist page, and one Letterboxd list becomes an import list for Radarr (auto-download). Nothing is ever written to Letterboxd.
- **Streaming services.** Tick the services you pay for: titles on them ask before Add and are left out of the Radarr list.
- **Hide titles** you saw elsewhere (**Watched it**) or do not want (**Not interested**) from the trending rows.

**Everywhere**

- **Jellyfin sign-in.** Profile tiles (a user without a password signs in with one press), a Quick Connect code on the TV, or name and password.
- **Optional PIN gate** in front of the web app, shared with the other apps of the [transit family](#the-transit-family). The TV and Windows apps skip it with a device key.
- **Works without the server, too.** The web app can talk straight to a Jellyfin address; skip marks and preferences then stay on that device and the extra features are off.

Out of scope: music, photos, live TV, plugins, cloud accounts and remote access. For remote access, use your own VPN or reverse proxy.

## Requirements

- **Jellyfin 10.10 or newer**, reachable from your devices. Tested against Jellyfin 12.4.0.
- **Docker with Compose**, for the Terminal server (amd64; arm64 is untested).
- **Web:** any modern browser. Chrome and Edge play the most formats directly.
- **Samsung TV:** Tizen 5.0 or newer (2019 models and later), Developer Mode, and [Apps2Samsung](https://github.com/Apps2Samsung/Apps2Samsung) on a Windows PC to install it.
- **Windows app:** Windows 10 or 11 with the [.NET 11 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/11.0) and WebView2 (built into Windows 11).
- **Optional:** Radarr and Sonarr (add, delete, queue, auto-remove), a free [TMDB API key](https://www.themoviedb.org/settings/api) (trending, cast, ratings, streaming services, original language), [yt-resolver](https://github.com/lucaslobasso/yt-resolver) (YouTube trailers and recaps), [Unmanic](https://github.com/Unmanic/unmanic) (transcode status), a Letterboxd account.

## Install

### 1. Server (Docker)

A prebuilt image is published to the GitHub Container Registry as `ghcr.io/lucaslobasso/terminal` (`latest` follows `main`, version tags follow releases; linux/amd64).

```bash
git clone https://github.com/lucaslobasso/terminal.git
cd terminal/docker
cp .env.example .env      # set JELLYFIN_URL, then any optional features
docker compose pull       # the prebuilt image
docker compose up -d
```

**Build from source instead** (any architecture, a few minutes the first time): `docker compose up -d --build`.

The smallest `.env` is one line, the Jellyfin address as other devices on your network reach it (not `localhost`):

```bash
JELLYFIN_URL=http://192.168.1.10:8096
```

Open `http://<your-host>:7335` and sign in with your Jellyfin user. The database lives in `docker/data/`.

**No Jellyfin yet?** The compose file has an optional Jellyfin service behind the `jellyfin` profile: set `MEDIA_PATH` to your media folder (mounted read-only), run `docker compose --profile jellyfin up -d`, finish Jellyfin's setup wizard on port 8096 and add your libraries.

#### A complete compose example

If you already run Jellyfin and the *arr apps in Docker, put Terminal on the same network and use the container names. Everything except `JELLYFIN_URL` is optional; leave a variable out to keep that feature off.

```yaml
services:
  terminal:
    image: ghcr.io/lucaslobasso/terminal:latest
    # Or build from source instead of the image:
    # build:
    #   context: https://github.com/lucaslobasso/terminal.git#main
    #   dockerfile: docker/Dockerfile
    container_name: terminal
    ports:
      - "7335:7335"
    volumes:
      - ./terminal/data:/data          # SQLite database
      - ./transit:/transit             # PIN gate users (shared by the transit apps)
    environment:
      # Jellyfin as your devices reach it. ":8096" means "the host the device reached Terminal on, port 8096".
      JELLYFIN_URL: ":8096"
      JELLYFIN_INTERNAL_URL: http://jellyfin:8096   # how Terminal itself reaches Jellyfin
      JELLYFIN_API_KEY: ${JELLYFIN_API_KEY}         # auto-remove, Letterboxd sync
      RADARR_URL: http://radarr:7878
      RADARR_API_KEY: ${RADARR_API_KEY}
      SONARR_URL: http://sonarr:8989
      SONARR_API_KEY: ${SONARR_API_KEY}
      TMDB_API_KEY: ${TMDB_API_KEY}                 # trending, cast, ratings, streaming services
      YT_RESOLVER_URL: http://yt-resolver:7340      # YouTube trailers and recaps
      UNMANIC_URL: http://unmanic:8888              # transcode status
      TRANSIT_SECRET: ${TRANSIT_SECRET}             # PIN gate on (any long random string)
      TRANSIT_DEVICE_KEY: ${TRANSIT_DEVICE_KEY}     # lets the TV and Windows apps skip the PIN
    restart: unless-stopped
```

Keep the secrets in a `.env` file next to it, never in the compose file you share.

### 2. Samsung TV

Terminal is not in the Samsung store. You install it once from a PC; after that it updates itself from your Terminal server.

1. Download `Terminal.wgt` from the [latest release](https://github.com/lucaslobasso/terminal/releases/latest), or build it: `cd client && npm ci && npm run wgt` (writes `client/dist-tizen/Terminal.wgt`). If your server uses the [PIN gate](#pin-gate-optional), build it yourself with the same key: `TRANSIT_DEVICE_KEY=<key> npm run wgt`; the release file has no key. For the [Smart Hub Preview](#smart-hub-preview-tv-home-bar) tiles add the preview URL: `TRANSIT_PREVIEW_URL=http://<server-ip>:7335/tv/preview.json TRANSIT_DEVICE_KEY=<key> npm run wgt`.
2. Put the TV in Developer Mode: open **Apps**, type `12345` on the remote, turn **Developer mode** on, enter the IP address of the PC that runs Apps2Samsung, and restart the TV.
3. In Apps2Samsung pick the TV, choose a custom `.wgt`, select `Terminal.wgt`, keep the default certificate and install.
4. Open Terminal on the TV, enter your server's address (for example `192.168.1.20:7335`) and sign in (Quick Connect works well with a remote).

"Author certificate not match" means an older Terminal signed with another certificate is installed: uninstall it, then install again. To sign with your own Tizen Studio certificate instead (`npm run package:tizen`), see [`client/shells/tizen/README.md`](client/shells/tizen/README.md).

### 3. Windows app

A small window that shows your Terminal server. It is only a client (WebView2): it never installs or starts a server.

- **From the release:** download `Terminal-<version>-win-x64.zip` from the [latest release](https://github.com/lucaslobasso/terminal/releases/latest), unzip it anywhere, set `"server"` in the `terminal.json` next to `Terminal.exe` to your server (for example `http://192.168.1.20:7335`), and run `Terminal.exe`.
- **Installed, with a Start menu shortcut** (from a clone, PowerShell 7):

  ```powershell
  pwsh windows/publish.ps1                   # builds dist-windows\Terminal and the zip
  pwsh windows/install.ps1                   # installs to %LOCALAPPDATA%\Programs\Terminal
  pwsh windows/install.ps1 -DeviceKey <key>  # same, plus the PIN gate device key
  ```

  With the PIN gate on, the key comes from `-DeviceKey <key>`, else the `TRANSIT_DEVICE_KEY` environment variable, else `-EnvFile <path>` (a `.env` file that holds `TRANSIT_DEVICE_KEY`, such as the one next to your compose file). It is never printed. For example: `pwsh windows/install.ps1 -EnvFile C:\path	o\docker\.env`.

  The installed app reads `%LOCALAPPDATA%\Terminal\terminal.json` (written once, never overwritten).

`terminal.json`:

| Key | Default | What it does |
| --- | --- | --- |
| `server` | `http://localhost:7335` | The Terminal server to show. |
| `deviceKey` | none | The server's `TRANSIT_DEVICE_KEY`, so the app skips the PIN gate. |
| `devtools` | `false` | Turns on the context menu and F12 for debugging. |

F11 (or the player's fullscreen button) fills the screen, taskbar included. Media keys control the player. One window at a time; the tray icon has Open and Exit.

### Browser and phone

Open `http://<your-host>:7335`. The page has a web app manifest, so a phone or desktop browser can install it ("Add to Home screen" or "Install"). Narrow screens get a bottom bar instead of the side rail.

## Configuration

The server reads environment variables (with Docker: `docker/.env`, which the compose file passes on). Each optional feature stays off while its variables are empty; clients ask `GET /api/capabilities` what is on. A URL that is set must be a full `http://` or `https://` address, and each Radarr/Sonarr URL needs its key (the server refuses to start otherwise).

| Variable | Default | What it does |
| --- | --- | --- |
| `JELLYFIN_URL` | required | Jellyfin **as your devices reach it**, for example `http://192.168.1.10:8096`; it is handed to the clients, so not `localhost`. Or just a port, `:8096`: clients then use the host they reached Terminal on (survives a changing LAN IP) and `JELLYFIN_INTERNAL_URL` is required. |
| `JELLYFIN_INTERNAL_URL` | `JELLYFIN_URL` | How the server itself reaches Jellyfin, for example `http://jellyfin:8096` on a Docker network. |
| `JELLYFIN_API_KEY` | empty | A Jellyfin API key (Dashboard > API Keys). Needed for auto-remove (with Radarr or Sonarr) and Letterboxd sync; also refreshes the library after a delete. |
| `RADARR_URL`, `RADARR_API_KEY` | empty | Radarr (for example `http://radarr:7878`) and its API key (Radarr > Settings > General). Adding, deleting, cancelling and the queue for movies. |
| `SONARR_URL`, `SONARR_API_KEY` | empty | The same for Sonarr (for example `http://sonarr:8989`), for series and anime. |
| `TMDB_API_KEY` | empty | A TMDB v3 API key or v4 read access token. Trending and popular-anime rows, cast and trailers on pages of titles not in the library, TMDB and Letterboxd ratings, where-to-watch logos, Settings > Streaming services, and the original-language audio pick. Trending and adding also need Radarr or Sonarr. |
| `YT_RESOLVER_URL` | empty | The [yt-resolver](https://github.com/lucaslobasso/yt-resolver) sidecar. Turns on YouTube trailers and "previously on" recaps. |
| `YT_RESOLVER_TOKEN` | empty | Shared secret sent to yt-resolver as `X-Resolver-Token`, if it asks for one. |
| `UNMANIC_URL` | empty | [Unmanic](https://github.com/Unmanic/unmanic), for example `http://unmanic:8888`. Turns on the transcode status. |
| `TRANSCODE_TARGET_CODEC` | `hevc` | The video codec Unmanic produces (Jellyfin's name for it); a file in it counts as transcoded. |
| `TRANSIT_SECRET` | empty (gate off) | Any long random string. Turns on the [PIN gate](#pin-gate-optional). Use the same value in every transit app. |
| `TRANSIT_DEVICE_KEY` | empty | The key the TV and Windows apps send to skip the PIN. |
| `TERMINAL_PREVIEW_USER` | empty | The Jellyfin user (name or id) whose tiles the TV home bar shows ([Smart Hub Preview](#smart-hub-preview-tv-home-bar)). Empty: the first PIN user with a Jellyfin user, else the auto-remove owner, else the only Jellyfin user. |
| `TRANSIT_USERS` | `/transit/users.json` | The shared PIN users file. The compose file mounts `docker/transit/` at `/transit`. |
| `TERMINAL_PORT` | `7335` | Port the server listens on. |
| `TERMINAL_DATA` | `/data` in Docker, else `./data` | Folder for the SQLite database (`terminal.db`). |
| `TERMINAL_WEB` | `wwwroot` next to the binary | Folder with the built web client. Without it the server serves only its API. |
| `MEDIA_PATH` | `./media` | Compose only, with the `jellyfin` profile: your media folder, mounted read-only into the bundled Jellyfin. |

**Older names.** Terminal used to be called Reel. `REEL_PORT`, `REEL_DATA` and `REEL_WEB` are still read when the `TERMINAL_*` names are not set (deprecated), an old `reel.db` is renamed to `terminal.db` on first start, and the old `X-Reel-Token` header is still accepted.

### PIN gate (optional)

With `TRANSIT_SECRET` set, the web app asks for a per-user PIN (4 to 8 digits) before it shows anything, and remembers the browser. The users are shared with the other transit apps through one `users.json` in the `/transit` volume. It sits on top of Jellyfin's own sign-in: the PIN gets you into Terminal, then Terminal signs you in to Jellyfin as before.

Create the first user (the PIN is read from stdin). `--jellyfin-user` maps them to a Jellyfin profile, which is then signed in for them on a new browser (its password is still asked for if it has one):

```bash
printf '1234\n' | docker exec -i terminal /app/terminal-server --transit-set-pin alice --jellyfin-user alice
```

Manage users later in **Settings > Users**, or with `--transit-list-users` and `--transit-delete-user <name>`. The TV and Windows apps skip the PIN with `TRANSIT_DEVICE_KEY` (see their install steps); a device without the key gets 401 errors.

### Smart Hub Preview (TV home bar)

Like Netflix, Terminal can show tiles on the Samsung home bar while its icon has focus: **Continue watching** (what you are partway through, plus the next episode of each series you are watching, newest first; a fresh next episode reads "New episode") and **Recently added** (new movies and series you have not watched). A tile plays the item or opens its page. The TV fetches `GET /tv/preview.json` from the server about every 10 minutes; the pictures come from `/tv/preview/img/` (the server fetches them from Jellyfin, so the TV needs no Jellyfin sign-in).

- The server needs `JELLYFIN_API_KEY`; without it, or when Jellyfin is unreachable, the preview is empty and the TV shows its default. It shows one person's list (`TERMINAL_PREVIEW_USER`, see above), and leaves out what that person hid from Continue watching.
- Build the `.wgt` with `TRANSIT_PREVIEW_URL=http://<server-ip>:7335/tv/preview.json` (and `TRANSIT_DEVICE_KEY` when the PIN gate is on: it goes into the URL as `?k=`, as the TV cannot send headers there) and install it again. Older installs keep working without tiles.
- Samsung documents the preview for 2016-2021 TVs; whether a sideloaded app shows it has not been checked on a real TV yet.

## Settings

Everything else is set in the app, in **Settings** (the gear at the bottom of the rail). Most of it is saved on the server and shared by all devices; panels for features that are off do not appear.

| Panel | Option | Default | What it does |
| --- | --- | --- | --- |
| Profile | Switch user / sign out | | Shows the Jellyfin user signed in here and leaves to the profile picker. |
| Account | Sign out | | With the PIN gate on: who is signed in on this device. |
| Users | Add, change PIN, delete | | With the PIN gate on (not on the TV): the PIN users and their Jellyfin profile. |
| Playback | Audio, per library | Auto | Auto, or one of Japanese, English, Spanish, Portuguese, French, German, Italian, Korean, Chinese. Auto = the title's original language when the file has several tracks, else the file's default. |
| Playback | Subtitles, per library | Default (English, CC first) | Default, Off, or one of the languages above. A language here means full dialogue subtitles. |
| Playback | Trailer and recap quality | 1080p | 4K (VP9, browsers only), 1080p, 720p, Data saver. TVs use 1080p at most; a failing quality steps down. Admin, needs yt-resolver. |
| Library cleanup | Auto-remove watched media | Off | Removes watched movies and episodes through Radarr/Sonarr once a day. Admin, needs `JELLYFIN_API_KEY` plus Radarr or Sonarr. |
| Library cleanup | Remove after | 7 days | 1 to 60 days after the last play. |
| Library cleanup | Whose watching counts | none | The Jellyfin profile whose plays count (also the profile Letterboxd marks). Lists **Coming up** and **Recently removed** follow. |
| Adding | Movie quality, Series quality | the only profile, else one named `1080+` | Radarr/Sonarr quality profile for new titles. Admin. |
| Adding | Movie folder, Series folder | the first root folder | Where Radarr/Sonarr store new titles. |
| Adding | Seasons | All | Which seasons a one-press add of a show monitors: All, First or Latest. Specials are never monitored. |
| Streaming services | Services you have | none | Titles on them ask before Add and are left out of the Radarr list. The catalogue is TMDB's for Argentina for now. Admin, needs `TMDB_API_KEY`. |
| Hidden titles | Restore | | Titles marked **Watched it** or **Not interested**, to bring back into the trending rows. |
| Letterboxd | Username | empty | Your Letterboxd profile name. Admin, needs `JELLYFIN_API_KEY` and an owner profile under Library cleanup. |
| Letterboxd | Auto-download list | `to-download` | The slug of your Letterboxd list whose films Radarr should download. |
| Letterboxd | Daily sync | Off | Once a day: reads your diary (RSS), marks those films played and reads your watchlist and list. |
| Letterboxd | Sync now / Import Letterboxd export | | Runs a sync; the import (web only) takes the export zip from letterboxd.com for your full history. Check the auto-remove warning it shows. |
| Letterboxd | Radarr list | | The address to paste in Radarr > Settings > Import Lists > Custom list. It holds a secret token; keep it private. |
| Windows app | | | Only in the Windows app: which server it shows. |
| TV app | Check for updates, Use bundled version | | Only on the TV: update now, or drop downloaded updates. |

## How it looks

| | |
| --- | --- |
| ![A movie page with ratings, where to watch and cast](docs/screenshots/movie.webp) | ![A show page with seasons and episodes](docs/screenshots/show.webp) |
| **Movie page:** TMDB and Letterboxd ratings, where to watch, cast, trailer. | **Show page:** episodes per season, recap of the last season, transcode status. |
| ![The Movies library as a poster grid](docs/screenshots/library.webp) | ![Search with Movies, Shows and Anime tabs](docs/screenshots/search.webp) |
| **Library:** sort by recently added, A-Z, release date or rating. | **Search:** trending titles to add, with what is already in the library marked. |
| ![The Letterboxd watchlist](docs/screenshots/watchlist.webp) | ![The download queue with status filters](docs/screenshots/queue.webp) |
| **Watchlist:** your Letterboxd watchlist with download states. | **Queue:** Radarr and Sonarr progress, filtered by status. |
| ![The player with English subtitles](docs/screenshots/player.webp) | ![Settings: Adding and Streaming services](docs/screenshots/settings.webp) |
| **Player:** chapters on the seek bar, subtitles, intro and credits marks. | **Settings:** adding defaults and your streaming services. |

The TV layout at 1920x1080, with the focus ring a remote moves:

![Terminal on a TV](docs/screenshots/tv.webp)

## Using it

**Remote keys**

| Key | Action |
| --- | --- |
| Arrows | Move focus |
| Enter | Select; hold it on a card to open its actions |
| Tools / red key | Actions of the focused item |
| Back | Go back (leaves the app from the first screen) |
| Play / Pause | Play or pause |
| Rewind / Fast forward | Jump back or forward |
| Previous / Next | Previous or next episode |
| Channel Up / Down | Next or previous chapter |

In the browser the same keys work on a keyboard: Space plays and pauses, Backspace goes back, Page Up/Down change chapter, the context-menu key or a right-click opens an item's actions, and the mouse moves the focus. **Alt+L** opens Search from anywhere, even while typing.

**Mark an intro or credits**

1. Play an episode. At the start of the intro choose **Mark intro** (the flag button); it turns amber and reads **Intro ends here**.
2. At the end of the intro choose **Intro ends here** (Back cancels). If the season already has a mark, choose **This episode only** or **Whole season**.
3. Credits work the same with the chequered-flag button. Intros are measured from the start of the episode and credits from its end, so one mark fits episodes of different lengths. A **Skip** button then appears in the other episodes.

**Removing media**

Jellyfin should mount your media **read-only**; Radarr and Sonarr own the files. Terminal finds the item in Radarr or Sonarr (by TMDB, TVDB or IMDb id, then by path) and asks that app to remove it so it does not come back:

| What | Terminal asks |
| --- | --- |
| A movie | Radarr deletes the movie and its files and adds an import exclusion. |
| An episode, a season, or the watched episodes | Sonarr deletes the episode files and unmonitors those episodes. A file that also holds an unwatched episode is kept. |
| A series | Sonarr deletes the series and its files and adds an import list exclusion. |

Only Jellyfin administrators can delete. Titles Radarr or Sonarr do not manage cannot be deleted from Terminal. Every delete is logged (`docker logs terminal`).

**Auto-remove** runs once a day. A played movie or episode is removed once its last play by the owner profile is older than the set number of days, unless it is kept (the item, its season or its series) or anyone is partway through it. Check **Coming up** before you turn it on.

## Update

```bash
cd terminal
git pull
cd docker
docker compose pull && docker compose up -d     # or: docker compose up -d --build (from source)
```

TVs then offer the new interface themselves (**Update available**, or **Settings > TV app > Check for updates**). Reinstall the `.wgt` only when the TV says **A new TV app is needed**. For the Windows app, download the new zip, or run `windows/publish.ps1` and `windows/install.ps1` again (your `terminal.json` is kept).

## How it works

```
 Samsung TV app ──┐
 Windows app ─────┼──> MediaApi ──> Jellyfin adapter ──> Jellyfin
 Web app ─────────┘   (own interface)                        ^
        │                                                    │
        │ skip marks, preferences, add/delete, ratings,      │
        │ trailers, Letterboxd                               │
        └──────> Terminal server (SQLite) ──> Radarr, Sonarr, TMDB, Letterboxd,
                                              yt-resolver, Unmanic
 Video streams go straight from Jellyfin to the device ──────┘
```

- **MediaApi.** The clients talk to their own small, backend-neutral interface ([`client/src/api/types.ts`](client/src/api/types.ts)); today a Jellyfin adapter implements it.
- **Terminal server.** A .NET 11 Native AOT minimal API with SQLite. It serves the web app and the TV updates, and stores what Jellyfin has no place for: skip marks, per-library languages, kept and hidden items, settings, Letterboxd data and cached ratings. It validates every request's Jellyfin token, and only admins reach the managing features. Library video never passes through it; only trailer and recap streams do.
- **Playback.** The client tells Jellyfin what the device can play. Jellyfin direct plays, remuxes or converts only the audio when it can, and transcodes the video only when it must.
- **TV app.** A small loader plus a cached copy of the interface; new versions come from the server's `/tv/`, are checked against checksums, and roll back on their own if they fail to start.

## Troubleshooting

- **Clients cannot reach Jellyfin.** `JELLYFIN_URL` is handed to the clients, so it must be an address they can reach (not `localhost`). Use `JELLYFIN_INTERNAL_URL` for the address the server uses.
- **No Add, Queue or trending.** Those are for Jellyfin administrators and need Radarr or Sonarr (trending also a TMDB key). Check `GET /api/capabilities`.
- **A TV or the Windows app gets 401 errors.** The PIN gate is on and the device has no key, or the wrong one. Build the `.wgt` and install the Windows app with the server's `TRANSIT_DEVICE_KEY`.
- **"Author certificate not match" on the TV.** Uninstall the old Terminal from the TV, then install again.
- **The TV's errors.** The TV app sends them to the server log: `docker logs terminal | grep tvlog`.
- **A TV update does not start.** The app goes back to the previous version by itself after 10 seconds and says so. **Settings > TV app > Use bundled version** drops downloaded updates.
- **The Windows window says the server does not answer.** Check that the container runs and that `server` in `terminal.json` is right, then choose Retry.
- **Letterboxd shows nothing.** The username must be set and the daily sync or **Sync now** run once; the first read of a large watchlist takes a while (about one page a second). Letterboxd has no lookup for TV shows, so shows mostly carry TMDB ratings.
- **The server refuses to start after an upgrade from Reel.** The old container still holds the database. Stop it first, then start the new one.

## Uninstall

- **Server:** `docker compose down` in `docker/`, then delete `docker/data/` (and `docker/transit/` if no other app uses it).
- **TV:** remove the app from the TV's app list.
- **Windows:** `pwsh windows/install.ps1 -Uninstall`, or delete the unzipped folder. Settings, window position and the WebView2 cache stay in `%LOCALAPPDATA%\Terminal`; delete it to remove them too.

## Contributing

Issues and pull requests are welcome. [`CLAUDE.md`](CLAUDE.md) is the contributor guide: conventions, the Tizen 5.0 (Chromium 63) constraints the client follows, and how the shared [transit-ui](https://github.com/lucaslobasso/transit-ui) files are vendored (never edit `client/src/ui/transit/`).

Client (Node.js 22+, in `client/`):

```bash
npm ci
npm run dev            # Vite on http://localhost:5173; add ?mock=1 for made-up data and no server
npm test               # unit tests (Vitest)
npm run typecheck
npm run build          # web build into dist/
npm run build:tizen    # TV build into dist-tizen/, with the Chromium 63 compatibility guard
npm run wgt            # build:tizen, then an unsigned dist-tizen/Terminal.wgt
```

Server (.NET 11 SDK, in `server/`):

```bash
dotnet test
JELLYFIN_URL=http://192.168.1.10:8096 dotnet run --project Terminal.Server
```

Windows app (repo root): `dotnet build windows/Terminal.Windows -c Release`. The `docker/Dockerfile` does the whole build, web client included.

Screenshots: [`docs/screenshots/capture.mjs`](docs/screenshots/capture.mjs) takes them read-only from a running server (it answers every write locally), and `to-webp.py` converts them.

```
client/                 TypeScript + Preact + Vite
  src/api/              MediaApi (types.ts), Jellyfin adapter, server client
  src/player/           playback, subtitles, track choice, smart skip
  src/ui/               app shell, focus navigation, screens
  shells/tizen/         Samsung TV packaging (own README)
windows/                WinForms + WebView2 client, publish.ps1, install.ps1
server/
  Terminal.Server/      the Terminal server (.NET 11 Native AOT, SQLite)
  Terminal.Server.Tests/  API and logic tests (upstreams faked)
docker/                 Dockerfile, compose.yaml, .env.example
docs/screenshots/       README pictures and the script that takes them
```

**Status.** Early (v0.1.0). Unit tests cover the logic; the TV app has run on real Samsung TVs but is less tested than the web app. Samsung TVs since 2018 do not decode DTS or TrueHD (Jellyfin converts that audio), 10-bit H.264 and, on 2019 TVs, AV1 need Jellyfin's video transcode, and ASS on the TV is plain text. Planned: Terminal's own lightweight server behind the same `MediaApi`.

## The transit family

Four self-hosted apps that share one look ([transit-ui](https://github.com/lucaslobasso/transit-ui)), one PIN gate and the same clients: a Samsung TV app, a Windows app and the browser.

| App | What it plays | Port |
| --- | --- | --- |
| [Terminal](https://github.com/lucaslobasso/terminal) | Series, anime and movies from Jellyfin | 7335 |
| [Tube](https://github.com/lucaslobasso/tube) | YouTube Music | 7336 |
| [Line](https://github.com/lucaslobasso/line) | Manga (Suwayomi sources) and PDF/EPUB/CBZ books | 7337 |
| [Route](https://github.com/lucaslobasso/route) | Your own folders: raw files and a player | 7338 |

## License

MIT, see [LICENSE](LICENSE). Bundles Fira Code (SIL Open Font License 1.1, see `client/src/ui/transit/fonts/OFL.txt`).
