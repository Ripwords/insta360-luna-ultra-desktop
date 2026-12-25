# Feature map — what's mapped, what's implemented, what's still WIP

The Luna Ultra has no published API. Everything this app does was reconstructed
from the [`diamondfsd/luna-ai-cut`](https://github.com/diamondfsd/luna-ai-cut)
protocol extraction and then **re-measured against the real camera**, because the
extraction describes a 2020-era device and this one has drifted from it.

That drift is the reason this page exists. The camera's failure mode is silent:
it **accepts** a write, **echoes** the option type as successful, and **reads
back** a value that a stale enum renders under the wrong name. Nothing errors.
So "the code sends it" is not evidence a feature works — only the camera's own
screen is. Everything below is graded on that bar.

That extraction is also **incomplete**, not just stale: it names 164 message
codes where the current Insta360 app names 459. Two thirds of the control
protocol has never been described here, and that is where every parked feature
turns out to live — see [`PROTOCOL-GAP.md`](PROTOCOL-GAP.md).

- **Measured against:** Insta360 Luna Ultra, firmware **v1.0.238** (Colour
  Recovery notes are from **v1.0.283**)
- **Measurement tooling:** `scripts/probe-colorspace.mjs`, `scripts/probe-codes.mjs`
- **Findings of record:** [`specs/2026-07-25-camera-protocol-calibration.md`](superpowers/specs/2026-07-25-camera-protocol-calibration.md),
  [`PROTOCOL-GAP.md`](PROTOCOL-GAP.md)
- **Test suite:** 462 unit tests across 40 files and 279 component tests across 31, plus Rust protocol/integration tests

## Legend

|     | Meaning                                                                                                                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ✅  | **Shipping.** In the packaged release, verified on-device.                                                                                                            |
| 🧪  | **Dev-only.** Built, but behind a flag in `app/utils/features.ts` that is off in release builds.                                                                      |
| 🚧  | **Partial.** Works, with a known limitation stated in the row.                                                                                                        |
| ⏸   | **On hold.** A named command exists but its number does not, see [On hold](#on-hold--the-lever-has-a-name-not-a-number). One exception, Colour Recovery, has neither. |
| ⛔  | **Not on this camera.** Described by the extraction, does not exist on this firmware.                                                                                 |
| ○   | **Not started.** Understood, not built.                                                                                                                               |

---

## Connection & session

| Feature                                             | Status | Notes                                                                                                                                 |
| --------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| TCP control handshake (port 6666, UCD2 framing)     | ✅     | Rust, `src-tauri/src/luna.rs`. Auth handshake + device info.                                                                          |
| HTTP media index (port 80)                          | ✅     | A live control session is what unlocks it.                                                                                            |
| File listing via `GET_FILE_LIST`                    | ✅     | Replaced HTML autoindex scraping, which firmware 1.0.238 dropped.                                                                     |
| Finds the camera by itself                          | ✅     | The Camera page tries every 3 s while it is open, then opens onto the picture. A deliberate disconnect pauses it.                     |
| Auto-reconnect with backoff                         | ✅     | 1s → 2s → 5s → 10s → 15s, repeating; retries immediately on OS `online`.                                                              |
| Health detector / forced disconnect                 | ✅     | 3 consecutive failed requests plus a failed probe drops the session and leaves it dropped. Paused while a download is receiving data. |
| Manual host override                                | ✅     | Persisted. An address with a port is refused, because the control and media ports are fixed; run the mock server on them.             |
| Request queue with priority + concurrency cap       | ✅     | 4 slots, priority-ordered (thumbnail < listing < preview), pausable so a full-screen open is not queued behind a grid of thumbnails.  |
| Device readout (serial, firmware, storage, battery) | ✅     | Settings page + viewfinder HUD.                                                                                                       |

## Live view

| Feature                              | Status | Notes                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OSC MJPEG preview                    | ✅     | Probed first; used when the camera offers it.                                                                                                                                                                                                                                                                                                         |
| Control-session H.265/H.264 stream   | ✅     | `START_LIVE_STREAM` → Rust bridges the socket to a local HTTP port.                                                                                                                                                                                                                                                                                   |
| Annex-B → WebCodecs decode to canvas | ✅     | NAL splitting, access-unit assembly, keyframe gating in `app/utils/annexB.ts`.                                                                                                                                                                                                                                                                        |
| Sharper preview on screen            | ✅     | Drawn with WebGL2 at the picture's size on screen, up to 4K: enlarged along edges, then lightly sharpened (AMD FSR 1.0, MIT). Not used when the picture is shown at 1280×720 or smaller. Without WebGL2 the plain picture shows. Pictures taken from the preview stay plain. `app/utils/previewUpscaler.ts`.                                          |
| Preview auto-start / auto-stop       | ✅     | Starts on connect, releases the viewfinder's claim on the preview before navigation.                                                                                                                                                                                                                                                                  |
| Composition grids                    | ✅     | Thirds, square grid, golden ratio, Fibonacci spiral (four turns), diagonals, centre cross. Drawn only in the app (`app/utils/guides.ts`), never in the photo or video.                                                                                                                                                                                |
| Webcam mode (OBS)                    | 🧪     | Serves a Browser-source page at `http://127.0.0.1:49283/obs` (raw H.265 at `/webcam.h265`, MPEG-TS at `/webcam.ts`). Pauses thumbnails, downloads and the Camera page preview while on. The computer has no internet over Wi-Fi meanwhile: the camera cannot join another network.                                                                    |
| Stream diagnostics                   | 🧪     | Inside the settings slide-over, which is gated with `allSettings`.                                                                                                                                                                                                                                                                                    |
| Preview resolution control           | ⛔     | Resolution follows the camera mode, read from the stream. **`START_LIVE_STREAM` field 7 is not the lever:** asking for 1920×1080p30, 1920×1080p60, 3840×2160p30 or 1280×720p30 (with a doubled bitrate) still streams 1280×720 H.265, and `LIVE_STREAM_PARAMS` (8234) reports 1280×720@29 every time (`scripts/probe-streaming.mjs res`, 2026-11-14). |
| Preview audio                        | ⛔     | `StartLiveStream` has `enableAudio`, `audioType`, `audioSampleRate` and `audioBitrate`, but with them set (ADTS, 48 kHz, 128 kb/s) the same three substreams arrive as without: 0x20 video, 0x30, 0x40 gyro. Nothing starts with an ADTS sync word (`scripts/probe-streaming.mjs audio`). Webcam mode stays video-only.                               |

## Capture

| Feature                                                   | Status | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Mode strip — Video, Pure, Slow-mo, Photo, Pano, Timelapse | ✅     | Sub-mode values re-measured; the extraction's Pano value (5) was wrong, it is **8**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| TimeShift                                                 | 🧪     | `VIDEO_TIMESHIFT` with capture mode 4, from published captures. Never run on a camera by this project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Timelapse interval and duration                           | 🧪     | The interval has its own commands (17 reads, 18 writes, milliseconds); the duration is option 54, seconds, 0 for no limit. Start and stop are 22 and 23. From published captures.                                                                                                                                                                                                                                                                                                                                                                                                                |
| Pano HDR                                                  | ⛔     | Defined in the extraction, **does not exist** on this camera. Removed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Record start/stop with the right capture mode             | ✅     | Per-mode `Capture_MODE_*`, not one generic start.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Stills capture (`TAKE_PICTURE`)                           | ✅     | Photo and Pano.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Recording status + elapsed timer                          | ✅     | Polled at 1 Hz from the camera's own status, not a local stopwatch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Adopt the mode the camera is already in                   | ✅     | Also re-points the settings layer at that mode's option set — settings are stored **per function mode**, so a stale one silently writes to the wrong mode and the read-back agrees with itself.                                                                                                                                                                                                                                                                                                                                                                                                  |
| Forced reset on entering Standard-only modes              | ✅     | Pure / Slow-mo / Timelapse / Pano get `color_mode = Standard`, `gamma_mode = none` written on entry. The camera does not do this for you.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Gimbal pan/tilt, recenter, flip                           | ✅     | `PHONE_COMMAND_GIMBAL_CONTROL` is message code **226** (`0x00E2`), which the vendored schema never had. Body from captures of the official app (Insta360Linker, apatassini/Insta360luna): action 1 with a ZigZag joystick vector (field 1 tilt, field 2 pan, each -100..100) resent every ~40 ms, the empty vector to stop; action 2 recenters, action 3 flips front/selfie. **Only acted on while the preview is streaming** — sent with the preview stopped, every command is acknowledged and nothing moves. Measured with `scripts/probe-streaming.mjs`: +60 pan turns right at about 34°/s. |
| AirPods head tracking (macOS)                             | 🚧     | `CMHeadphoneMotionManager` through `objc2-core-motion` at 50 Hz; the camera follows the head, from an estimate integrated at the measured 34°/s per 60 units (no angle was known to be readable when this was built; command 226 action 6 is reported to read one, see PROTOCOL-GAP.md). Headphones that are also the selected microphone run in hands-free mode and send no motion. **Pending:** an end-to-end run on the camera, and whether macOS keeps sending motion while the app is in the background.                                                                                    |
| Gimbal mode and follow speed                              | 🧪     | Option 91: field 4 is the mode (1 FPV, 2 Follow, 3 Pitch lock, 4 FPV-V, 5 Lock), field 2 the speed (1 slow, 2 medium, 3 fast). Each is written on its own.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Point-to-point move, A to B                               | 🧪     | Swap A and B to reverse a move. Smooth (default), Steady, Slow start, Slow finish and Dramatic shape steering and zoom. Click either picture to preview without recording. The curve sets the minimum time and the slider mark also accounts for framing. Joystick steering follows the curve with limited correction from angle readings (command 226, action 6). A miss over 0.5° (less at high zoom) fails the move. An earlier build worked on a Luna Ultra apart from a jerk at the start. The start fix, curves and previews are simulated only. `app/utils/gimbalMove.ts`.                |
| Subject tracking (Deep Track)                             | 🧪     | Box **237**, automatic **246**, cancel **238**, end automatic **231**, framing point **244**. An empty 200 proves nothing: the evidence is media substream **0x85**, one sample per preview frame, where field 2 is 2 while tracking and 3 when lost.                                                                                                                                                                                                                                                                                                                                            |
| Focus on a point or area                                  | 🧪     | A write of photography option **94**: field 1 = 1, then x, y, w, h as fractions of the frame. Write-only. Right-click sends a small square, right-drag the box drawn, then **237** with the same box so the gimbal follows it.                                                                                                                                                                                                                                                                                                                                                                   |
| Focus mode and metering                                   | 🧪     | Options 93 (AF-C, AF-S, product showcase) and 46 (whole picture, faces).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Lens accessory detection                                  | 🧪     | Device option **169**, re-read when notification 8333 or 8341 arrives. **Unproven:** no published capture shows its value with a lens fitted, so the names are the app's enum and the manual choice in the lens menu is the fallback. The 1.5x converter only rescales the zoom numbers.                                                                                                                                                                                                                                                                                                         |
| Overheating and card warnings                             | 🧪     | Decoded from the camera's notifications.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| UltraPhoto sub-mode                                       | ○      | Value unmeasured. Guessing it would land you silently in ordinary Photo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Self-timer, RAW, Live Photo, photo size                   | 🧪     | In the bar under the picture in Photo. Options 26, 25, 85 and 40, from published captures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| AEB / burst                                               | 🧪     | Declared in `cameraControls.ts`, never exercised on-device.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Camera settings — the bar under the picture

The always-visible strip under the picture. Every chip here writes, reads
back, and shows a per-field verdict: ✔ applied · ⇄ differs · ? assumed
(proto3 omits defaults, so silence is ambiguous) · ✕ rejected.

| Chip               | Field / option type                      | Status | Notes                                                                                                                                                                                                                               |
| ------------------ | ---------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ISO                | `video_exposure` / `still_exposure`      | ✅     | The real lever is per-channel `ExposureOptions`, **not** the legacy `exposure_manual` (accepted, then reverts).                                                                                                                     |
| Shutter            | `video_exposure.shutter_speed` (seconds) | ✅     | ISO/shutter auto-state picks the program like a PASM dial: MANUAL / ISO_PRIORITY / SHUTTER_PRIORITY / AUTO.                                                                                                                         |
| EV                 | `exposure_bias`                          | ✅     | ±4 EV in 1/3 stops, sent as a signed **count of thirds**. **Disputed:** OpenInstaCine measured **tenths** of a stop on fw 1.1.15 (+0.3 → 3, −2.0 → −20). Check against the camera's screen: if +1 EV shows as +0.3, they are right. |
| Color              | `color_mode` (field 35)                  | ✅     | **Re-measured:** Standard=1, i-Log=2, Dolby Vision=5. The extraction said 0/1/2/3 with a VIVID that does not exist — which is how the app claimed i-Log for months while shooting Standard.                                         |
| Filter             | `gamma_mode` (field 18)                  | ✅     | The extraction calls this a gamma curve. It is the **Filter** picker: Original, 3 Leica profiles, 6 cinematic looks. Numbering is non-contiguous (Leica Chrome is 36).                                                              |
| Strength           | `filter_intensity` (field 104)           | ✅     | Does not exist in the extraction at all; found by scanning option-type numbers past the end of the enum. Cinematic filters only.                                                                                                    |
| Res / FPS / Ratio  | `record_resolution`                      | ✅     | Three axes rather than one 37-entry list. Each choice is re-solved against what exists, so you can't strand on 8K120.                                                                                                               |
| WB                 | `white_balance` + `white_balance_value`  | 🧪     | A read that lists option 13 alongside 39 clears the Kelvin value, which is why the read-back looked broken. It is now read on its own. **Pending:** confirm on the camera.                                                          |
| Sharpness          | `sharpness`                              | ✅     | Three levels: 0 Low, 1 Medium, 2 High (the old five-step list was wrong). A colour-mode change **rewrites** this, so colour writes force a full re-read.                                                                            |
| Aspect (Pano only) | `pano_aspect` (field 98)                 | ✅     | 360=1, 2:1=4. Separated from three co-travelling fields with a negative control.                                                                                                                                                    |
| Zoom               | `zoom_scale`                             | ✅     | 1×–15× (firmware 1.1.8+; earlier firmware caps at 12×), mouse wheel over the picture or a drag dial. Blind throttled writes during the gesture, one verified write on release.                                                      |

**Availability gating.** `$supported` cannot drive this UI — the camera lists an
option type as supported anywhere it will merely _parse_ it, including modes
whose own screen has no such picker. So the rules come from the manual and
on-device checks, in `app/utils/cameraCapabilities.ts`:

| Capture mode | Colour modes                  | Filters         | Resets on entry |
| ------------ | ----------------------------- | --------------- | --------------- |
| Video        | Standard, i-Log, Dolby Vision | yes (not in DV) | no              |
| Pure         | Standard only                 | yes             | **yes**         |
| Slow-mo      | Standard only                 | yes             | **yes**         |
| Timelapse    | Standard only                 | yes             | **yes**         |
| Photo        | no picker                     | yes             | no              |
| Pano         | no picker                     | —               | **yes**         |

Filters additionally need 4K@60 or lower. The manual lists Dolby Vision as
filter-supporting; the camera disagrees, and the camera wins.

**Resolutions.** 37 measured entries — 8K/4K/3K 1:1/2.7K/1080p, 2.35:1 and 9:16
crops, 24–240fps. The `VideoResolution` enum's 229 entries are _not_ used as the
source: most describe a different camera. The list only grows by measurement,
and `PENDING_RESOLUTIONS` is currently empty — every number seen on the wire has
been named off the camera's screen.

## Camera settings — the full panel

🧪 **Off in every build** (`FEATURES.allSettings = false`), reachable neither
from the bar under the picture nor from the page header.

The panel is written and renders every option the camera acknowledges. It is
gated because most of those controls have **never been exercised on-device**,
and the two that were checked properly — colour mode and filters — both turned
out to be writing wrong values against a stale schema _while reporting success_.
A panel of confident-looking controls that quietly do the wrong thing is worse
than no panel.

| Section       | Controls                                                                                                                       | Status                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Exposure      | Exposure mode, metering, metering enable, ISO ceiling                                                                          | 🧪 unverified                                                                                                    |
| Colour        | WB preset, colour temperature, colour mode, filter, filter strength, flicker, brightness, contrast, saturation, hue, sharpness | 🧪 partly verified — colour/filter/strength/sharpness are proven via the bar under the picture; the rest are not |
| Format        | Video resolution, photo size, FOV, RAW capture, bitrate                                                                        | 🧪 unverified                                                                                                    |
| Capture       | Self-timer, AEB frames, burst frames, burst window, pre-record cache                                                           | 🧪 unverified                                                                                                    |
| Stabilisation | FlowState, low-light EIS, sport-mode preview, preview noise reduction                                                          | 🧪 unverified                                                                                                    |
| Device        | Mute microphone                                                                                                                | 🧪 unverified                                                                                                    |

**To ship this:** verify each control the way colour mode was verified — set it
from the app, read the camera's own screen, and confirm they agree — then flip
the flag. Partial verification is possible: the section could ship a row at a
time.

## Gallery & media

| Feature                                               | Status | Notes                                                                                                                                                                                                                    |
| ----------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Date-grouped grid                                     | ✅     |                                                                                                                                                                                                                          |
| Photo / video filter                                  | ✅     |                                                                                                                                                                                                                          |
| Internal vs SD card filter                            | ✅     | Only appears once the camera reports SD-card files.                                                                                                                                                                      |
| Three thumbnail sizes                                 | ✅     |                                                                                                                                                                                                                          |
| Multi-select: click, shift-range, per-day, select-all | ✅     |                                                                                                                                                                                                                          |
| Full-screen preview with metadata + keyboard nav      | ✅     |                                                                                                                                                                                                                          |
| Viewport-directed thumbnail loading                   | ✅     | Opened item first, then outward.                                                                                                                                                                                         |
| Session LRU media cache                               | ✅     | Caches the _derived_ artifact (display blob / decoded preview), not the multi-MB source.                                                                                                                                 |
| Video thumbnails & playback                           | 🚧     | The camera's LRV proxies are H.264/MP4 despite the extension; MIME is forced. WKWebView will not decode `blob:` video, so playback streams direct.                                                                       |
| 360 / pano viewer                                     | ✅     | Pannellum. The Luna tags 360s with neither a `PANO_` name nor GPano metadata, so detection is by 2:1 aspect plus a megapixel window — which correctly excludes the 200MP stitched panorama (2:1 but flat, not a sphere). |
| DNG / RAW preview                                     | ✅     | Luna DNGs carry **no embedded JPEG** — raw 16-bit Bayer only. A pure-TypeScript subsample-demosaic-gray-world pipeline renders a recognisable preview. No copyleft RAW library.                                          |
| Delete from camera storage                            | ✅     | Over the control channel, with confirmation. Permanent.                                                                                                                                                                  |
| Rename / move / in-app trash                          | ○      | Not attempted.                                                                                                                                                                                                           |

## Downloads & watermark

| Feature                                          | Status | Notes                                                                                                   |
| ------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------- |
| Background download queue with per-file progress | ✅     |                                                                                                         |
| Streamed straight to the Downloads folder        | ✅     | Videos only, written as `<name>.part` and renamed when complete. Photos are buffered for the watermark. |
| Retry failed transfers, clear finished           | ✅     | A transfer that receives nothing for 30 s fails with "The camera stopped sending data".                 |
| Official Luna Ultra watermark on photos          | ✅     | The genuine Insta360 asset, placed per the camera's real aspect-ratio layout table.                     |
| Watermark settings + reset                       | ✅     | Settings page.                                                                                          |
| Watermark on video                               | ○      | Videos transfer untouched — this needs a re-encode, which is a different piece of work entirely.        |

## App shell

| Feature                                     | Status | Notes                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arctic (light) / Midnight (dark) colourways | ✅     | Matching the camera's finishes.                                                                                                                                                                                                                                                               |
| 3D camera model with orbit controls         | ✅     | From the hi-fi scan, black or white to match the theme.                                                                                                                                                                                                                                       |
| Signed auto-updates                         | ✅     | Checked on launch, hourly and from Settings; delta updates from GitHub Releases.                                                                                                                                                                                                              |
| Local control: MCP server                   | 🧪     | Off by default, `POST /mcp` on `127.0.0.1:17823` only. MCP 2026-07-28, 2025-11-25 and 2025-06-18. Status, preview picture, recording, photo, mode, zoom, gimbal and tracking. Requests with a web page's `Origin` get 403 and a foreign `Host` gets 421. No password. `src-tauri/src/mcp.rs`. |
| Local control: plain HTTP                   | 🧪     | The same server's `/api/` addresses for recording, tracking and status. `src-tauri/src/local_control.rs`.                                                                                                                                                                                     |
| Local control: point the gimbal at an angle | 🧪     | Uses the absolute angle command that other projects report. Not yet confirmed on this camera. The app reads the angle back, and says so when the camera doesn't answer or the gimbal doesn't arrive. `app/composables/useGimbalPointing.ts`.                                                  |
| macOS notarization                          | ○      | Signed ad-hoc only — needs a paid Apple Developer ID. Until then, `xattr -cr`.                                                                                                                                                                                                                |
| Windows code signing                        | ○      | SmartScreen warns on first launch.                                                                                                                                                                                                                                                            |
| Mock camera server for dev/tests            | ✅     | Vendored under `luna_mock_server/`.                                                                                                                                                                                                                                                           |

---

## On hold — the lever has a name, not a number

Deep Track and tap to focus left this list on 2026-12-25: published captures
supplied their numbers (see Capture above). The rest are parked here. The split is not
luck — it is the shape of what the control protocol exposes so far.

**Every one of these is a command, and we were looking in the options
namespace.** That is the 2026-08-03 finding, and it retires the theory this
section was built on. See [`PROTOCOL-GAP.md`](PROTOCOL-GAP.md): the current
Insta360 app names **459** message codes to our schema's **164**, and each
feature below has a dedicated command sitting in the 297 we could not name.

They stay parked because names are not numbers — the app is AppShield-packed, so
the name → value mapping did not come out with the names. Nothing here is
sendable until it does. But the reason each one failed is now known, and it was
never "the protocol does not expose this."

| Feature                    | Status | What was tried                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Colour Recovery (v1.0.283) | ⏸      | Photography option types 1–400, device option types 1–400, all 11 named `PHONE_COMMAND_GET_*`, `GET_SUBMODE_OPTIONS` in 16 request shapes, unsolicited notifications. Nothing moves with the toggle. It visibly changes the preview, so it is real — just not observable here. **No command named for it yet** — the only one of the five still without a candidate.                                                               |
| Gimbal gyro stream         | ⏸      | `PHONE_COMMAND_GET_GYRO` is fully defined and answers nothing to any of 20 request shapes. `NotificationCameraPostureUpdate` carries only ROTATE_0/90/180/270/UP/DOWN — "is it upside down", not an angle. **`gimbal_status.proto` and `CAMERA_NOTIFICATION_PTZ_STATE` are the real carriers** — see the 8302 capture below. The angle itself may not need this: command 226 action 6 is reported to read it, see PROTOCOL-GAP.md. |

**Zoom is in the same shape** and is shipping anyway: it works through the
`zoom_scale` option, while `PHONE_COMMAND_GET_ZOOM` / `SET_ZOOM` and a
`CAMERA_NOTIFICATION_ZOOM` push exist and would remove the read-back guesswork.

**The gimbal does talk on this channel** — measured 2026-08-03 with
`node scripts/probe-codes.mjs listen`, which prints unsolicited frames while the
camera is moved. Code **8302** fires an 18-byte, 9-varint message whose field 2
and field 3 toggle 1 → 0 as the gimbal reaches its pan limits, in two clean
per-direction clusters. Two other unnamed notifications appeared alongside it
(8293 announcing a `RECORD_RESOLUTION` change, and 8298, 8317). Our schema's
notification block stops at 8250, which is why none of this was ever seen.

**Superseded:** "command codes above 152 were never scanned" was the standing
note here, on the grounds that an unnamed code could be a setter or a reset. The
scan is also pointless — `probe-codes.mjs calibrate` measured the camera
answering an absent code, a bad payload and a valid-but-empty request with the
same empty reply, so there is no oracle to scan with. Names have to come from
outside the wire, and they now have.

---

## How something moves from WIP to shipped

The bar, in order. Skipping step 2 is what produced every wrong value listed on
this page.

1. **Find the lever.** `node scripts/probe-colorspace.mjs pair <before> <after> --all`
   — snapshot, change one thing on the camera, snapshot, diff. Use `series` for a
   list of values, `scan --max 200` when the setting has no field in the schema
   at all. Never run two `snapshot`s from one paste; the diff will truthfully
   report that nothing moved.
2. **Confirm against the camera's own screen.** Set it from the app, then look at
   the camera. A write that is accepted, echoed and read back is _not_ evidence.
3. **Record the numbers** in `scripts/build-schema.mjs` overrides and re-run it.
4. **Encode the availability rules** in `app/utils/cameraCapabilities.ts`, with
   the manual page or the on-device check that established them.
5. **Write the test**, then wire the control.
6. **Flip the flag** in `app/utils/features.ts`.

Re-run `node scripts/probe-colorspace.mjs calibrate` after any firmware update.
It is one read-only pass that prints a paste-ready override block.

## Next up, roughly in order

1. **Verify the full settings panel section by section** and open `allSettings`.
   Stabilisation and Format are the highest-value rows.
2. **Measure the UltraPhoto sub-mode value**, the last unmeasured capture mode.
3. **Run the 🧪 rows under Capture on a camera** — tracking, tap to focus, lens
   detection, gimbal modes and timelapse come from other people's captures.
4. **Apple Developer ID signing + notarization**, which removes the `xattr` step
   from installation entirely.
