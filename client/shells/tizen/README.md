# Terminal for Samsung Tizen TV

This folder wraps the Terminal web client as a Tizen 5.0+ TV app. The client code is the same as on the web. Only the packaging lives here.

Files:

- `config.xml`: the Tizen app manifest (id, privileges, settings).
- `index.html`: the page the TV loads. It uses classic scripts because the app runs from `file://`.
- `icon.png`: the app icon (512x512), vendored from transit-ui with the web icons in `client/public/` (`node ../transit-ui/sync.mjs terminal`). Do not edit it here.
- `assemble.mjs`: collects the built files into `dist-tizen/app/` and checks them for APIs that Tizen 5.0 (Chromium 63) lacks. The library build inlines the transit-ui fonts into `app.css`; assemble writes the woff2 files back out to `app/fonts/` (dropping the woff fallbacks Chromium 63 does not need) and fails if any `url()` in `app.css` points at a missing file.
- `package.mjs`: signs the app into `dist-tizen/Terminal.wgt` and can install and run it on a TV.

## One-time setup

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
