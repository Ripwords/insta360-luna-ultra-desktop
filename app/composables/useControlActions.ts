import { errorMessage } from "~/utils/errorMessage";
import { type GimbalAngle, readGimbalAngle, unwrapPan } from "~/utils/gimbalAngle";
import { type ControlAction, type ControlAnswer, done, refused } from "~/utils/localControl";
import { grabViewfinder } from "~/utils/viewfinderFrame";

type Asked<Kind extends ControlAction["kind"]> = Extract<ControlAction, { kind: Kind }>;

/** A little longer than the camera gets to confirm a start or a stop. */
const CAPTURE_LIMIT_MS = 8000;
/** A little longer than tracking waits for its first sample. */
const TRACKING_LIMIT_MS = 4000;
/** Whoever asked for the status waits three seconds for all of it. */
const ANGLE_LIMIT_MS = 1500;
const POLL_MS = 100;

const NOT_CONNECTED = "The camera is not connected. Connect it in the app first.";
const NO_PREVIEW = "There is no preview. Open the Camera page in the app and start the preview.";

/** Whether it came true before the limit. */
async function until(settled: () => boolean, limit: number): Promise<boolean> {
  const deadline = Date.now() + limit;
  while (!settled()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return true;
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/** Runs what another app asks for through the same paths as the buttons, so every lock applies. */
export function useControlActions() {
  const { isConnected } = useCamera();
  const capture = useCameraCapture();
  const { settings, device, setZoom, verdict, error: settingsError } = useCameraSettings();
  const zoom = useCameraZoom();
  const gimbal = useGimbal();
  const { pointAt } = useGimbalPointing();
  const tracking = useTracking();
  const { battery, storage } = useCameraTelemetry();
  const { hasFrame, stalled } = useLiveView();
  const { enabled: webcamOn } = useWebcam();

  async function record({ to }: Asked<"recording">): Promise<ControlAnswer> {
    const { phase } = capture;
    if (to === "toggle" && phase.value !== "recording" && phase.value !== "idle") {
      return refused("The camera is busy or has not said whether it is recording.");
    }
    const stopping = to === "stop" || (to === "toggle" && phase.value === "recording");
    const reason = await (stopping ? capture.stop() : capture.start());
    if (reason) return refused(reason);
    const wanted = stopping ? "idle" : "recording";
    await until(() => !["starting", "stopping"].includes(phase.value), CAPTURE_LIMIT_MS);
    if (phase.value === wanted) return done({ recording: !stopping });
    return refused(
      capture.error.value ??
        `The camera has not confirmed that the recording ${stopping ? "stopped" : "started"}.`,
    );
  }

  async function takePhoto(): Promise<ControlAnswer> {
    const reason = await capture.shoot();
    return reason ? refused(reason) : done({ photo: "requested" });
  }

  async function setMode({ mode }: Asked<"setMode">): Promise<ControlAnswer> {
    const { current, busy, error, modes } = capture;
    if (!modes.some(({ id }) => id === mode)) return refused("This app does not offer that mode.");
    if (busy.value) return refused("The camera is still busy with the last change.");
    const before = current.value.id;
    await capture.selectMode(mode);
    if (current.value.id !== mode) {
      return refused(error.value ?? "The camera did not switch modes.");
    }
    return done({ mode, note: before === mode ? null : error.value });
  }

  async function zoomTo({ zoom: asked }: Asked<"setZoom">): Promise<ControlAnswer> {
    const { min, max, scale, pending } = zoom;
    if (pending.value !== null) return refused("Someone is zooming in the app right now.");
    const [low, high] = [min.value * scale.value, max.value * scale.value];
    // The limits are given rounded, and asking for exactly those has to work
    if (asked < tenth(low) || asked > tenth(high)) {
      return refused(`The zoom goes from ${tenth(low)} to ${tenth(high)}.`);
    }
    await setZoom(Math.min(Math.max(asked / scale.value, min.value), max.value));
    if (verdict("zoom_scale") !== "confirmed") {
      return refused(settingsError.value ?? "The camera did not confirm the zoom.");
    }
    return done({ zoom: tenth(zoom.zoom.value * scale.value) });
  }

  /** Why the gimbal cannot be turned right now. */
  function gimbalBlocked(): string | null {
    if (!gimbal.ready.value) return NO_PREVIEW;
    if (gimbal.acting.value) return "The gimbal is still busy with the last change.";
    if (gimbal.owner.value === "move") {
      return "Point-to-point is running. Stop it in the app, or wait until it is over.";
    }
    return null;
  }

  async function turn(act: () => Promise<void>, name: string): Promise<ControlAnswer> {
    const blocked = gimbalBlocked();
    if (blocked) return refused(blocked);
    await act();
    return gimbal.error.value ? refused(gimbal.error.value) : done({ gimbal: name });
  }

  async function point({ pan, tilt, relative }: Asked<"pointGimbal">): Promise<ControlAnswer> {
    const blocked = gimbalBlocked();
    return blocked ? refused(blocked) : pointAt({ pan, tilt, relative });
  }

  const trackingNow = () => ({
    tracking: tracking.active.value,
    searching: (tracking.auto.value || tracking.starting.value) && !tracking.active.value,
  });

  async function track({ to }: Asked<"tracking">): Promise<ControlAnswer> {
    const { active, starting, auto, error, ready } = tracking;
    const on = active.value || starting.value || auto.value;
    if (to === "stop" || (to === "toggle" && on)) {
      // The camera may be asked to stop something it started by itself, so ask even when idle
      if (!ready.value && !on) return done(trackingNow());
      return (await tracking.stop())
        ? done({ tracking: false })
        : refused(error.value ?? "Tracking did not stop.");
    }
    if (!ready.value) return refused(NO_PREVIEW);
    if (gimbal.owner.value === "move") return refused(gimbalBlocked() ?? "The gimbal is in use.");
    if (!on) await tracking.trackAuto();
    await until(() => !starting.value, TRACKING_LIMIT_MS);
    return error.value ? refused(error.value) : done(trackingNow());
  }

  function look(): ControlAnswer {
    if (webcamOn.value) {
      return refused("The preview is off while the camera works as a webcam. Turn that off first.");
    }
    if (!hasFrame.value || stalled.value) return refused(NO_PREVIEW);
    try {
      const image = grabViewfinder();
      return image ? done({}, image) : refused(NO_PREVIEW);
    } catch {
      return refused("This camera's preview can be shown, but not copied as a picture.");
    }
  }

  function recordingNow(): boolean | null {
    const phase = capture.phase.value;
    if (phase === "recording" || phase === "stopping") return true;
    return phase === "idle" ? false : null;
  }

  async function angleNow(): Promise<GimbalAngle | null> {
    if (!gimbal.ready.value) return null;
    const late = new Promise<null>((resolve) => setTimeout(resolve, ANGLE_LIMIT_MS, null));
    return Promise.race([readGimbalAngle().catch(() => null), late]);
  }

  async function report(): Promise<ControlAnswer> {
    if (!isConnected.value) return done({ connected: false });
    const angle = await angleNow();
    const recording = recordingNow();
    const { video_sub_mode: video, photo_sub_mode: photo } = device.value;
    const left = settings.value.remaining_time;
    const { known, min, max, scale } = zoom;
    return done({
      connected: true,
      preview: hasFrame.value && !stalled.value,
      mode: video || photo ? capture.current.value.id : null,
      recording,
      recordingSeconds: recording ? Math.floor(capture.elapsed.value) : null,
      recordingSecondsLeft: typeof left === "number" && !capture.isPhoto.value ? left : null,
      zoom: known.value ? tenth(zoom.zoom.value * scale.value) : null,
      zoomMin: tenth(min.value * scale.value),
      zoomMax: tenth(max.value * scale.value),
      gimbalPan: angle && tenth(unwrapPan(angle.pan)),
      gimbalTilt: angle && tenth(angle.tilt),
      ...trackingNow(),
      battery: battery.value?.level ?? null,
      charging: battery.value?.charging ?? null,
      storageFreeBytes: storage.value?.free ?? null,
      storageTotalBytes: storage.value?.total ?? null,
    });
  }

  async function perform(action: ControlAction): Promise<ControlAnswer> {
    if (action.kind === "status") return report();
    if (!isConnected.value) return refused(NOT_CONNECTED);
    switch (action.kind) {
      case "recording":
        return record(action);
      case "tracking":
        return track(action);
      case "takePhoto":
        return takePhoto();
      case "setMode":
        return setMode(action);
      case "setZoom":
        return zoomTo(action);
      case "pointGimbal":
        return point(action);
      case "recenterGimbal":
        return turn(gimbal.recenter, "recentered");
      case "flipGimbal":
        return turn(gimbal.flip, "flipped");
      case "look":
        return look();
    }
  }

  const run = (action: ControlAction): Promise<ControlAnswer> =>
    perform(action).catch((cause: unknown) => refused(errorMessage(cause, "That did not work.")));

  return { run };
}
