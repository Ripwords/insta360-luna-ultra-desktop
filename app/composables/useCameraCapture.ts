import { CAPTURE_MODES, findMode, modeForState, type CameraMode } from "~/utils/cameraModes";
import { resetsToStandard } from "~/utils/cameraCapabilities";
import { errorMessage } from "~/utils/errorMessage";
import { FEATURES } from "~/utils/features";
import {
  readCaptureStatus,
  routeOf,
  startRoute,
  stopRoute,
  stopRouteFor,
  takePicture,
} from "~/utils/lunaCapture";
import {
  readDeviceOption,
  writeDeviceOptions,
  writePhotographyOptions,
} from "~/utils/lunaSettings";

/** How often to ask the camera what it is doing. */
export const POLL_MS = 1000;
/** How long the camera gets to show that a start or a stop took effect. */
export const CONFIRM_LIMIT_MS = 6000;
/** A second press this soon after the first is the same double click. */
export const REPEAT_GUARD_MS = 500;
/** How long a passing remark such as "Photo requested" stays up. */
const NOTICE_MS = 3000;

/**
 * Modes offered in the strip. Detection still uses the full CAPTURE_MODES list,
 * so a camera already in a hidden mode is recognised — we just don't offer to
 * switch into the ones that aren't verified yet.
 */
const VISIBLE_MODES = FEATURES.extraCaptureModes
  ? CAPTURE_MODES
  : CAPTURE_MODES.filter((mode) => mode.id === "video" || mode.id === "photo");

/** One camera, so one poller, however many components show what it is doing. */
const poller = {
  users: 0,
  timer: null as ReturnType<typeof setInterval> | null,
  /** The session whose question is still out. */
  asking: null as number | null,
  /** Goes up around every command. A status asked for before one says nothing about it. */
  sequence: 0,
};
let lastTrigger = 0;

export function useCameraCapture() {
  const { isConnected } = useCamera();
  const { epoch, onSessionChange } = useCameraSession();
  const { settings, device, mode: functionMode, load, dropReads } = useCameraSettings();
  const {
    reported,
    stale,
    asked,
    route,
    transition,
    listingsOwed,
    phase,
    canStop,
    locked,
    lockReason,
  } = useCaptureState();

  const modeId = useState<string>("camera-capture-mode", () => "video");
  const busy = useState<boolean>("camera-capture-busy", () => false);
  const error = useState<string | null>("camera-capture-error", () => null);
  const notice = useState<string | null>("camera-capture-notice", () => null);
  /** Why a new capture may not begin. Never stands in the way of a stop. */
  const startBlock = useState<string | null>("camera-capture-block", () => null);

  onSessionChange("capture-controls", () => {
    busy.value = false;
    error.value = null;
    notice.value = null;
    lastTrigger = 0;
    stopPolling();
    startPolling();
  });

  const current = computed<CameraMode>(() => findMode(modeId.value) ?? CAPTURE_MODES[0]!);
  const isPhoto = computed(() => current.value.captureMode === undefined);
  const recording = computed(() => reported.value?.activity === "recording");
  const elapsed = computed(() => (recording.value ? (reported.value?.seconds ?? 0) : 0));

  /** Why nothing new can be captured right now, in words, or null when it can. */
  function blocked(): string | null {
    if (!isConnected.value) return "The camera is not connected.";
    if (phase.value === "timed") return "The camera is still taking a photo.";
    if (locked.value) return "The camera is already recording.";
    if (busy.value) return "The camera is still busy with the last change.";
    if (!asked.value) return "Still checking what the camera is doing.";
    return startBlock.value;
  }
  const canStart = computed(() => !isPhoto.value && blocked() === null);
  const canShoot = computed(() => isPhoto.value && blocked() === null);

  /** Stop waiting for a confirmation that is not coming, and say what is known. */
  function expireTransition() {
    const waiting = transition.value;
    if (!waiting?.until || Date.now() < waiting.until) return;
    transition.value = null;
    if (waiting.kind === "starting") {
      if (!waiting.heard) return;
      route.value = null;
      error.value = "The camera did not start recording.";
    } else if (waiting.heard) {
      error.value = "The camera is still recording. Try stopping it again.";
    } else {
      reported.value = null;
      route.value = null;
    }
  }

  async function refreshStatus() {
    if (!isConnected.value || poller.asking === epoch.value) return;
    const session = epoch.value;
    const sequence = poller.sequence;
    poller.asking = session;
    const status = await readCaptureStatus().catch(() => null);
    if (poller.asking === session) poller.asking = null;
    if (epoch.value !== session || poller.sequence !== sequence) return;

    asked.value = true;
    stale.value = status === null;
    if (status) {
      const wasActive = (reported.value?.activity ?? "idle") !== "idle";
      reported.value = status;
      const kind = transition.value?.kind;
      if (status.activity === "idle" && (wasActive || kind === "stopping")) {
        listingsOwed.value = LISTINGS_AFTER_CAPTURE;
      }
      if (kind) transition.value = { ...transition.value!, heard: true };
      const running = status.activity === "recording";
      if (kind === "starting" ? running : kind === "stopping" && !running) transition.value = null;
      if (!running && kind !== "starting") route.value = null;
    }
    expireTransition();
  }

  const reportedMode = () =>
    modeForState(
      device.value.video_sub_mode ? String(device.value.video_sub_mode) : undefined,
      device.value.photo_sub_mode ? String(device.value.photo_sub_mode) : undefined,
    );

  /**
   * Adopt whatever mode the camera is actually in, rather than assuming.
   *
   * Crucially this also points the settings layer at that mode's option set.
   * Photography options are stored per function mode, so a stale `functionMode`
   * sends every write to the wrong mode — and because the read-back checks that
   * same wrong mode, it agrees and the UI reports a false "applied" while the
   * live camera is untouched. Setting `functionMode` triggers a settings reload
   * through its own watcher in useCameraSettings.
   */
  function syncModeFromCamera() {
    const detected = reportedMode();
    if (!detected) return;
    modeId.value = detected.id;
    functionMode.value = detected.functionMode;
  }

  /** Ask for both sub-modes and take them over. Null when the camera does not say. */
  async function readMode(session: number): Promise<CameraMode | null> {
    const video = await readDeviceOption("VIDEO_SUB_MODE");
    const photo = await readDeviceOption("PHOTO_SUB_MODE");
    if (epoch.value !== session || (!video && !photo)) return null;
    return modeForState(
      video?.video_sub_mode ? String(video.video_sub_mode) : undefined,
      photo?.photo_sub_mode ? String(photo.photo_sub_mode) : undefined,
    );
  }

  function adoptMode(mode: CameraMode) {
    const video = mode.field === "video_sub_mode";
    device.value = {
      ...device.value,
      video_sub_mode: video ? mode.subMode : "VIDEO_NONE",
      photo_sub_mode: video ? "PHOTO_NONE" : mode.subMode,
    };
    modeId.value = mode.id;
    functionMode.value = mode.functionMode;
  }

  async function selectMode(id: string) {
    const target = findMode(id);
    if (!target || busy.value || !isConnected.value) return;
    if (target.id === modeId.value && reportedMode()?.id === id) return;
    error.value = lockReason.value;
    if (locked.value) return;

    const session = epoch.value;
    const before = current.value;
    busy.value = true;
    try {
      const accepted = await writeDeviceOptions([target.optionType], {
        [target.field]: target.subMode,
      });
      const took = accepted.includes(target.optionType);
      let found = await readMode(session);
      // Accepted settings can read back their old value for a while
      const deadline = Date.now() + CONFIRM_LIMIT_MS;
      while (took && found && found.id !== target.id && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
        if (epoch.value !== session) return;
        found = await readMode(session);
      }
      if (epoch.value !== session) return;

      if (found ? found.id !== target.id : !took) {
        const still = found ?? before;
        error.value = `The camera did not switch to ${target.label}. It is still in ${still.label}.`;
        if (found && found.id !== before.id) {
          dropReads();
          adoptMode(found);
          await load();
        }
        return;
      }

      // Pano, PureVideo, Slow-mo and Timelapse only shoot Standard with no
      // filter, and the camera does not clear either on the way in — switching
      // from i-Log leaves color_mode where it was. Write the reset before
      // reading back, or the panel would show the one value it can offer while
      // the camera shot something else entirely.
      let reset = true;
      if (resetsToStandard(target.id)) {
        const types = ["COLOR_MODE", "VIDEO_GAMMA_MODE"];
        const cleared = await writePhotographyOptions(target.functionMode, types, {
          color_mode: "COLOR_MODE_NORMAL",
          gamma_mode: "FILTER_NONE",
        }).catch((): string[] => []);
        if (epoch.value !== session) return;
        reset = types.every((type) => cleared.includes(type));
      }

      dropReads();
      adoptMode(target);
      await load();
      if (epoch.value !== session) return;
      if (!reset) {
        error.value = `${target.label} shoots in Standard colour without a filter, but the camera did not confirm that. Check the picture before you start.`;
      }
    } catch (cause) {
      if (epoch.value === session) {
        error.value = errorMessage(cause, `The camera did not switch to ${target.label}.`);
      }
    } finally {
      if (epoch.value === session) busy.value = false;
    }
  }

  /** Send a command that changes what the camera is capturing. Null when accepted. */
  async function send(command: () => Promise<void>, refused: string): Promise<string | null> {
    const session = epoch.value;
    busy.value = true;
    error.value = null;
    notice.value = null;
    poller.sequence += 1;
    try {
      await command();
      return epoch.value === session ? null : "The connection to the camera ended.";
    } catch (cause) {
      const message = errorMessage(cause, refused);
      if (epoch.value === session) error.value = message;
      return message;
    } finally {
      if (epoch.value === session) {
        poller.sequence += 1;
        busy.value = false;
      }
    }
  }

  /** Start recording. Null when the camera took the command, otherwise why not. */
  async function start(): Promise<string | null> {
    const reason = blocked() ?? (isPhoto.value ? "Choose a video mode before recording." : null);
    if (reason) return reason;
    const session = epoch.value;
    const started = routeOf(current.value);
    reported.value = null;
    route.value = started;
    transition.value = { kind: "starting", until: null, heard: false };
    const refused = await send(() => startRoute(started), "The camera did not start recording.");
    if (epoch.value !== session) return refused;
    if (refused) {
      // It may have started all the same, so ask before offering another go
      transition.value = null;
      asked.value = false;
    } else {
      transition.value = { kind: "starting", until: Date.now() + CONFIRM_LIMIT_MS, heard: false };
    }
    void refreshStatus();
    return refused;
  }

  /** Stop the recording that is running, however it was started. */
  async function stop(): Promise<string | null> {
    if (!canStop.value) {
      if (phase.value === "stopping") return "The camera is already stopping.";
      if (phase.value === "starting") return "The recording is still starting.";
      return "Nothing is recording.";
    }
    const session = epoch.value;
    const running = route.value ?? stopRouteFor(reported.value?.state ?? "", modeId.value);
    transition.value = { kind: "stopping", until: null, heard: false };
    const refused = await send(() => stopRoute(running), "The camera did not stop recording.");
    if (epoch.value !== session) return refused;
    transition.value = refused
      ? null
      : { kind: "stopping", until: Date.now() + CONFIRM_LIMIT_MS, heard: false };
    void refreshStatus();
    return refused;
  }

  /** Take a picture. Null when the camera took the command, otherwise why not. */
  async function shoot(): Promise<string | null> {
    const reason = blocked() ?? (isPhoto.value ? null : "Choose a photo mode to take a photo.");
    if (reason) return reason;
    const session = epoch.value;
    const refused = await send(() => takePicture(), "The camera did not take the photo.");
    if (refused || epoch.value !== session) return refused;
    listingsOwed.value = LISTINGS_AFTER_CAPTURE;
    const remark = "Photo requested";
    notice.value = remark;
    setTimeout(() => {
      if (notice.value === remark) notice.value = null;
    }, NOTICE_MS);
    await refreshStatus();
    return null;
  }

  /**
   * One button for both kinds of mode: stills take a picture, video toggles a
   * recording. The camera's own status decides which way the toggle goes.
   */
  async function trigger() {
    const now = Date.now();
    if (now - lastTrigger < REPEAT_GUARD_MS) return;
    if (canStop.value) {
      lastTrigger = now;
      await stop();
      return;
    }
    if (["starting", "stopping", "timed"].includes(phase.value) || busy.value) return;
    lastTrigger = now;
    const reason = blocked();
    if (reason) error.value = reason;
    else await (isPhoto.value ? shoot() : start());
  }

  watch(
    () => `${device.value.video_sub_mode} ${device.value.photo_sub_mode}`,
    () => syncModeFromCamera(),
  );

  watch(isConnected, (connected) => connected && void refreshStatus(), { immediate: true });

  /** Only a connected camera has anything to say. */
  function startPolling() {
    if (!import.meta.client || !isConnected.value || poller.users === 0) return;
    poller.timer ??= setInterval(() => {
      expireTransition();
      void refreshStatus();
    }, POLL_MS);
  }
  function stopPolling() {
    if (poller.timer) clearInterval(poller.timer);
    poller.timer = null;
  }
  poller.users += 1;
  startPolling();
  onScopeDispose(() => {
    poller.users -= 1;
    if (poller.users === 0) stopPolling();
  });

  const elapsedLabel = computed(() => {
    const total = Math.max(0, Math.floor(elapsed.value));
    const minutes = String(Math.floor(total / 60)).padStart(2, "0");
    const seconds = String(total % 60).padStart(2, "0");
    return `${minutes}:${seconds}`;
  });

  return {
    modes: VISIBLE_MODES,
    modeId,
    current,
    isPhoto,
    recording,
    elapsed,
    elapsedLabel,
    busy,
    error,
    notice,
    settings,
    phase,
    stale,
    locked,
    lockReason,
    canStart,
    canShoot,
    canStop,
    startBlock,
    start,
    stop,
    shoot,
    selectMode,
    trigger,
    refreshStatus,
  };
}
