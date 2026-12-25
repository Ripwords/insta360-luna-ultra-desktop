<p align="center">
  <img src="app-icon.png" alt="Luna Ultra Desktop" width="160" height="160" />
</p>

<h1 align="center">Luna Ultra Desktop</h1>

<p align="center"><strong>Frame the shot, steer your Insta360 Luna Ultra and hit record from your computer.</strong></p>

<p align="center">
  <a href="https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/download/v0.6.0/Luna.Ultra.Desktop_0.6.0_aarch64.dmg"><img src="https://img.shields.io/badge/Mac-Apple%20Silicon-2463C2?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Mac (Apple Silicon)" /></a>
  <a href="https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/download/v0.6.0/Luna.Ultra.Desktop_0.6.0_x64.dmg"><img src="https://img.shields.io/badge/Mac-Intel-2463C2?style=for-the-badge&logo=apple&logoColor=white" alt="Download for Mac (Intel)" /></a>
  <a href="https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/download/v0.6.0/Luna.Ultra.Desktop_0.6.0_x64-setup.exe"><img src="https://img.shields.io/badge/Download-Windows-2463C2?style=for-the-badge&logo=windows11&logoColor=white" alt="Download for Windows" /></a>
  <a href="https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/download/v0.6.0/Luna.Ultra.Desktop_0.6.0_amd64.AppImage"><img src="https://img.shields.io/badge/Download-Linux-2463C2?style=for-the-badge&logo=linux&logoColor=white" alt="Download for Linux" /></a>
</p>

<p align="center">
  <a href="#installing">Install &amp; first-launch help</a> ·
  <a href="https://ripwords.github.io/insta360-luna-ultra-desktop/">Documentation</a> ·
  <a href="https://ripwords.github.io/insta360-luna-ultra-desktop/demo/camera">try it in your browser</a>
</p>

![The Camera page in Midnight, with a live viewfinder, zoom dial, histogram and recording controls](screenshots/viewfinder.png)

<p align="center"><em>The built-in demo shows a simulated camera. Connect over Wi-Fi to see your own shot.</em></p>

## Check the shot before you press record

Join your Luna Ultra’s Wi-Fi and open **Camera**. The live viewfinder starts automatically. Scroll over the picture to zoom, adjust exposure or switch filters, then take a photo or start recording. Battery, free space and recording time stay in view.

## Film a move from start to finish

Drag the picture or use the arrow keys to pan and tilt the gimbal. To film a move hands-free, put the camera on a tripod and open **Point-to-point**.

Set **A** for a wide shot and **B** for a close-up. Pick a duration and a motion curve to control how the gimbal turns and zooms. Click either picture to preview the move, then choose **Record move**. Swap A and B to film it in reverse.

![Point-to-point with both shots set and the Smooth, Steady, Slow start, Slow finish and Dramatic curves](screenshots/point-to-point.png)

## Keep your subject in frame

Right-click to focus. Drag a box with the right mouse button to focus on a subject and follow it, or double-click to let the camera pick. Choose where the subject sits in the frame while you record.

Line up a horizon with the rule of thirds or turn the Fibonacci spiral to fit the shot. All six composition guides stay out of your photos and videos.

![A Fibonacci spiral over the demo viewfinder](screenshots/composition.png)

## Bring home a whole day of shots

Preview photos and clips full screen, filter by type or select a whole day. Download the batch in the background and follow each file’s progress. You can add the **official Insta360 Luna Ultra watermark** to photos and preview its position first. Videos transfer unchanged.

<p>
  <img src="screenshots/gallery-selection.png" alt="A day of photos and video selected in the gallery" width="49%" />
  <img src="screenshots/photo-watermark.png" alt="Download dialog showing the official watermark in the bottom left of a photo" width="49%" />
</p>

## Use your Luna Ultra in OBS

Turn on **Webcam mode** and paste the address into a Browser source in OBS 30 or later. Record the preview or start OBS Virtual Camera for a call. Use a separate microphone for audio.

**The camera’s Wi-Fi has no internet.** Online calls need a second connection such as Ethernet, USB tethering or another Wi-Fi adapter. Turn Webcam mode off to resume file transfers. [Set up OBS](https://ripwords.github.io/insta360-luna-ultra-desktop/docs/webcam)

## Give other apps camera controls

Ask a desktop AI assistant to check the framing, zoom in or take a photo over MCP. Use HTTP to start recording from a script or a hardware button. [Local control](https://ripwords.github.io/insta360-luna-ultra-desktop/docs/using-the-app#local-control) is off by default. Once enabled in **Settings**, any app on your computer can use it without a password.

> **In testing** · Point-to-point moves and curves, focus and tracking, gimbal modes, AirPods head tracking (macOS only), Webcam mode and local control. Check the camera’s screen before a take. See the [feature map](docs/FEATURES.md) for other controls still in testing and [protocol gaps](docs/PROTOCOL-GAP.md) for work on hold.

## Installing

Choose a download above or see [all installers](https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/latest). This unofficial app is **unsigned** and is not affiliated with Insta360. Only proceed past a first-launch warning if you trust the download.

<details>
<summary><strong>macOS</strong> · “Luna Ultra Desktop is damaged and can’t be opened”</summary>

The Mac app has an ad-hoc signature and lacks Apple notarization. Drag it to **Applications**. If Gatekeeper quarantines it, remove just the quarantine flag, then open it again or right-click and choose **Open**.

```bash
xattr -dr com.apple.quarantine "/Applications/Luna Ultra Desktop.app"
```

Adjust the path if you installed elsewhere. The broader `xattr -cr` option clears all extended attributes recursively. Apple Developer ID signing and notarization require a paid account.

Allow **Local Network** when prompted so the app can reach `192.168.42.1`. Check **System Settings › Privacy & Security › Local Network** if it can’t connect. If already enabled, toggle it off and on, then quit and reopen the app. Upgrades from before v0.3.4 may prompt again because the signature now covers the whole bundle.

</details>

<details>
<summary><strong>Windows</strong> · “Windows protected your PC”</summary>

In SmartScreen, choose **More info → Run anyway**. The MSI also prompts for administrator approval. The outbound camera connection normally needs no firewall changes.

</details>

<details>
<summary><strong>Linux</strong> · AppImage, .deb and .rpm</summary>

Make the AppImage executable and run it. In the download folder, use the filename you downloaded in place of `Luna.AppImage`.

```bash
chmod +x Luna.AppImage
./Luna.AppImage
```

Some systems need FUSE (`sudo apt install libfuse2` on Ubuntu 22.04). Alternatively, install a package with `sudo apt install ./*.deb` or `sudo dnf install ./*.rpm`. No local network permission is needed. Only AppImage supports automatic updates on Linux. Update packaged installs manually.

</details>

To connect, join the camera’s Wi-Fi and open **Camera**. If you disconnected manually, select **Connect camera**. You can change the default address in **Settings**. [Connection help](https://ripwords.github.io/insta360-luna-ultra-desktop/docs/connecting)

## Development

Built with [Tauri 2](https://v2.tauri.app/), [Nuxt 4](https://nuxt.com/), [Nuxt UI](https://ui.nuxt.com/) and [Three.js](https://threejs.org/). Install [Bun](https://bun.sh/), [Rust](https://rustup.rs/) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

<details>
<summary><strong>Run, test and build</strong></summary>

```bash
bun install
bun run dev      # Desktop app
bun run ui:dev   # Frontend only. Browsers cannot open the camera’s TCP socket.
bun run test     # Vitest in Node and Nuxt
bun run typecheck
bun run lint
cargo test --manifest-path src-tauri/Cargo.toml
bun run build    # Bundles in src-tauri/target/release/bundle/
```

Route camera calls through `CameraTransport` in [transport.ts](app/utils/transport.ts). Only that module imports `lunaClient` in the app, so tests and the docs demo can substitute a mock. [Oxlint](.oxlintrc.json) enforces this. See the [contributing guide](https://ripwords.github.io/insta360-luna-ultra-desktop/docs/contributing) for the docs build and camera checks.

</details>

<details>
<summary><strong>How it connects and how to test with a mock camera</strong></summary>

The Rust client uses UCD2 over TCP port 6666 for authentication, device information, file listings (`GET_FILE_LIST`) and deletion. A live session unlocks HTTP range downloads on port 80. The vendored mock server comes from [diamondfsd/luna-ai-cut](https://github.com/diamondfsd/luna-ai-cut).

Use a folder of test media. Both ports are fixed and port 80 may require elevated privileges.

```bash
sudo node luna_mock_server/server.mjs \
  --root ./test-media --host 127.0.0.1 --http-port 80 --tcp-port 6666
```

Run `bun run dev` and set the camera address to `127.0.0.1` in **Settings**. The mock covers connection, listing, downloads and deletion. Verify mode-specific settings on the camera’s own screen.

</details>

<details>
<summary><strong>Project layout</strong></summary>

```
app/                     Nuxt frontend (pages, components, composables, utils)
  composables/useCamera     Connection lifecycle, auto-reconnect
  composables/useGallery    Selection, filtering, delete
  composables/useDownloads  Download queue and watermark placement
  composables/useUpdater    Auto-update checker
  utils/lunaClient.ts       Bridge to the Rust commands + file listing
  utils/lunaIndex.ts        Media index parser
  utils/transport.ts        CameraTransport interface + registry
  utils/watermark*.ts       Official watermark placement engine
src-tauri/src/luna.rs    Luna Ultra TCP control protocol (Rust)
luna_mock_server/        Camera emulator for development and tests
scripts/probe-*.mjs      On-device protocol probes (calibration, live view, file list)
tests/                   Vitest unit tests, plus tests/nuxt/ composable tests needing a Nuxt runtime
docs/FEATURES.md         Feature map: shipped, gated, and on hold
docs/superpowers/specs/  Protocol findings of record
screenshots/             Product screenshots
```

</details>

## Releases & auto-updates

The app checks for signed updates on launch and hourly. Install from the sidebar or check manually in **Settings › Updates**. You need internet access for updates.

<details>
<summary><strong>Cut a release</strong></summary>

Preview notes with `bun run changelog`. Run `bun run release` to let [changelogen](https://github.com/unjs/changelogen) choose the version from [Conventional Commits](https://www.conventionalcommits.org/). Pass an explicit version or force a bump with `bun run release -- --patch`, `--minor` or `--major`.

The [release script](scripts/release.mjs) updates the changelog, package version, Tauri config, Cargo manifest and lockfile, and all four README downloads. It commits, tags and pushes.

The [release workflow](.github/workflows/release.yml) opens one draft on GitHub. [tauri-action](https://github.com/tauri-apps/tauri-action) builds for both Mac architectures, Windows and Linux, signs updates and uploads the bundles and `latest.json`. The draft publishes only when every platform succeeds.

</details>

<details>
<summary><strong>Configure update signing</strong></summary>

Check that the updater endpoint in `src-tauri/tauri.conf.json` points to [this repository’s latest.json](https://github.com/Ripwords/insta360-luna-ultra-desktop/releases/latest/download/latest.json). The public key is committed there. Store the existing passwordless, git-ignored private key as a repository secret. It needs no `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < src-tauri/luna-ultra-updater.key
```

**Keep the private key safe.** Losing it prevents existing installations from verifying new updates. To generate a replacement, use `bun x tauri signer generate -w src-tauri/luna-ultra-updater.key`, update the secret and paste the new public key into `tauri.conf.json`.

</details>

## Credits

Camera protocol and the official watermark assets are derived from [`diamondfsd/luna-ai-cut`](https://github.com/diamondfsd/luna-ai-cut). The message numbers for tracking, focus, gimbal modes and timelapse come from the protocol research in [OpenInstaCine](https://github.com/erik-sutton95/OpenInstaCine) and [LunaBridge](https://github.com/CaptRauti/LunaBridge), and the lens accessory facts from [insta360-nas](https://github.com/iliakonnov/insta360-nas) and [Insta360-Remote-CIQ](https://github.com/arsfabula/Insta360-Remote-CIQ). No code was taken from these four. Insta360 and Luna Ultra are trademarks of their respective owners. This is an unofficial companion app.
