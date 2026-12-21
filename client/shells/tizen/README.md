# Terminal for Samsung Tizen TV

This folder wraps the Terminal web client as a Tizen 5.0+ TV app. The client code is the same as on the web. Only the packaging lives here.

Files:

- `config.xml`: the Tizen app manifest (id, privileges, settings).
- `index.html`: the page the TV loads. It uses classic scripts because the app runs from `file://`. It loads `webapis.js`, the app config and the bundled UI's version stamp (`window.__transitApp`, `window.__transitBundle`, written in by assemble) and `boot.js`.
- `boot.js`: the boot loader ("shell"), hand-written ES5, shared with the other transit apps: vendored from transit-ui (`tizen/boot.js`), do not edit it here. It starts the cached UI or the bundled `app.js`/`app.css`, and stores downloaded updates. See [Updates](#updates).
- `icon.png`: the app icon (512x512), vendored from transit-ui with the web icons in `client/public/` (`node ../transit-ui/sync.mjs terminal`). Do not edit it here.
- `assemble.mjs`: collects the built files into `dist-tizen/app/` and checks them for APIs that Tizen 5.0 (Chromium 63) lacks. The shared part (copying `boot.js`, writing `index.html`, the version stamp, the `/tv/` bundle, the ES5 guard on `boot.js`) is `assemble-shell.mjs`, vendored from transit-ui; the app's names come from `client/src/app-config.json`. The library build inlines the transit-ui fonts into `app.css`; assemble writes the woff2 files back out to `app/fonts/` (dropping the woff fallbacks Chromium 63 does not need) and fails if any `url()` in `app.css` points at a missing file.
- `package.mjs`: signs the app into `dist-tizen/Terminal.wgt` with your Tizen Studio certificate and can install and run it on a TV.
- `wgt.mjs` (`npm run wgt`, vendored from transit-ui): writes `dist-tizen/Terminal.wgt` (`wgtName` in `app-config.json`) as an unsigned zip of `dist-tizen/app` (no signature files), for Apps2Samsung, which signs with its own certificate.

## Install with Apps2Samsung

The simplest way, no Tizen Studio needed. Steps are in the main [README](../../../README.md#samsung-tv): Developer Mode on the TV, `npm run wgt`, then Apps2Samsung with a custom `.wgt` and its default certificate. The sections below are for signing and installing with your own Tizen Studio certificate instead.

## Updates

The installed app is a thin shell: `index.html` + `boot.js` + a bundled copy of the UI. The UI itself updates from the Terminal server.

- `npm run build:tizen` also writes `dist-tizen/tv/`: `app.js`, `app.css` and `manifest.json` (`version` = content hash of the two files, `built` = build time, `shellMin`, `files` with `size` and `sha256`, `fonts`). The Docker image runs it and serves that folder at `/tv/` (no-cache, CORS `*`; a TV app runs from `file://`).
- Launch: `boot.js` reads IndexedDB (`terminal-ui`: `current` and `previous`) and starts the newest usable UI with no network wait: a cached one when it is newer than the bundled one, not marked bad and not needing a newer shell; else the bundled files. A cached UI is injected as inline `<style>` and `<script>` into the packaged document, so `webapis`/`tizen` keep working and the relative font `url()`s load the installed `fonts/`.
- Check: 5 s after the app starts (then every few hours) it fetches `/tv/manifest.json` (transit-ui `src/shell/shell.ts` and `src/shell/update.tsx`, vendored under `src/ui/transit/`; `src/ui/update.tsx` wires them to Terminal's toast, keys and focus). A newer version shows **Update available** (Update now / Later; Later hides it until the next launch). **Settings → TV app** shows `shell N · UI <version> (updated|bundled)` and has **Check for updates** and **Use bundled version**.
- Update now downloads both files, checks size and SHA-256 (size only where `crypto.subtle` is missing), stores them through `__transitShell.install()` (the old current becomes previous) and reloads.
- Rollback: a cached UI is on trial until the app calls `__transitShell.ready()` (first render). No ready within 10 s, or an uncaught error before it: the loader reloads, marks the version bad and starts the previous one (or the bundled one), and the app shows a toast. Automatic checks do not offer a bad version again; a manual check does.
- Reinstall needed: when `manifest.shellMin` is above the installed `SHELL_VERSION`, or the manifest lists a font the installed app lacks, the app says **A new TV app is needed** instead of offering the update.

When to bump: `SHELL_VERSION` in `boot.js` when `boot.js`, `index.html` or `config.xml` changes (that needs a reinstall anyway). `SHELL_MIN` in `assemble.mjs` only when the UI starts to depend on something a newer shell brings (a loader API, a privilege); raising it tells older installs to reinstall. Never raise it for ordinary UI changes.

Names and compatibility: the loader keeps Terminal's IndexedDB `terminal-ui` and state key `terminal.shell` (from `app-config.json`). Installs from before transit-ui 0.2.0 run the old Terminal-only `boot.js`, which exposes only `window.__terminalShell`; the UI also looks for that global, so those TVs take UI updates without a reinstall (`SHELL_VERSION` stays 1: the loader API did not change).

## Smart Hub Preview (shell 3, transit-ui 0.6.0)

Tiles on the TV home bar while the Terminal icon has focus (transit-ui `docs/integration.md` section 14). Build with the endpoint so `config.xml` gets the preview metadata and the `eden_resume` app control:

```
TRANSIT_PREVIEW_URL=http://<pc-ip>:7335/tv/preview.json TRANSIT_DEVICE_KEY=<key> npm run wgt
```

`?k=<key>` is appended to the endpoint (the TV's preview fetcher cannot send `X-Transit-Device`); without `TRANSIT_PREVIEW_URL` `config.xml` stays as it is. The block lives only in the packaged app, never in the `/tv/` bundle, so it takes a reinstall. The server side is `server/Terminal.Server/Preview.cs` (`/tv/preview.json`, images under `/tv/preview/img/`). A tile click reaches the UI through `onDeepLink` (`src/ui/deep-link.ts`, registered in `Main` in `app.tsx`, so a launching click waits until the app is connected): `{"a":"play","id"}` opens the player, `{"a":"open","id"}` the detail page, with Home underneath. On shell 2 installs the helpers do nothing; `SHELL_MIN` stays 1. Unverified on a real TV.

Tests: the loader, update logic and remote log are tested in transit-ui (`test/boot.test.mjs`, `test/shell.test.mjs`, `test/remote-log.test.mjs`, `test/assemble-shell.test.mjs`); `src/app-config.test.ts` pins the names installed TVs use.

## One-time setup (Tizen Studio)

1. Install Tizen Studio. In its Package Manager, add **TV Extensions** and **Samsung Certificate Extension**.
2. Put the TV in Developer Mode (check Samsung's docs if your model differs):
   - Open the Apps screen.
   - Type `12345` on the remote.
   - Turn Developer mode On.
   - Enter the IP address of this PC.
   - Restart the TV.
3. In Tizen Studio, open Certificate Manager. Create a **Samsung** certificate profile. Sign in with a Samsung account. Add the TV's DUID to the certificate (Certificate Manager can read it from a connected TV, or find it in the TV's settings).
4. Make the CLI easy to find. Either add `<tizen-studio>\tools\ide\bin` to PATH, or set `TIZEN_STUDIO` to the install folder. The script also tries `C:\tizen-studio` and `~/tizen-studio`.

## Build

```
npm run build:tizen
```

This type-checks, builds one `app.js` and `app.css`, and assembles `dist-tizen/app/`. The build fails if the bundle uses an API Tizen 5.0 does not have. It only prints a warning for `gap:` in CSS. Check that each one is on a grid container, because flexbox `gap` does not work in Chromium 63.

## Package and install

```
npm run package:tizen -- --profile MyProfile --install 192.168.1.50 --run
```

- `--profile` is the Certificate Manager profile name. You can set `TIZEN_PROFILE` instead.
- `--install <tv-ip>` connects with `sdb`, then installs `Terminal.wgt` on that TV.
- `--run` starts the app after the install.
- Without `--install`, you just get `dist-tizen/Terminal.wgt`.

## Notes

- The certificate only works on TVs whose DUIDs it lists. To use another TV, add its DUID and make a new certificate.
- An app installed in Developer Mode may stop working when the certificate expires. Package it again with a fresh certificate and reinstall.
- The manifest does not list a privilege for `webapis.appcommon.setScreenSaver`. If it throws a security error on the TV, check Samsung's docs for the AppCommon privilege and add it to `config.xml`.
- Debugging: `tizen run` and the Tizen Studio "Web Inspector" can open Chrome DevTools for the app on the TV. Samsung's docs describe the debug port flow (`sdb` forwards a port, then you open it in Chrome via `chrome://inspect`). The exact commands differ between Tizen versions, so check Samsung's docs.
