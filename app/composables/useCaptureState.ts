import type { CaptureRoute, CaptureStatus } from "~/utils/lunaCapture";

export type CapturePhase = "idle" | "starting" | "recording" | "stopping" | "timed" | "unknown";

interface Transition {
  kind: "starting" | "stopping";
  /** When to stop waiting for the camera to confirm. Null while the command is out. */
  until: number | null;
  /** Whether the camera has reported anything since the command. */
  heard: boolean;
}

/**
 * How often to read the file list after a capture. The camera can go idle
 * before the new file is in its list, so one reading may be too early.
 */
export const LISTINGS_AFTER_CAPTURE = 3;

/**
 * What the camera is capturing, as far as anyone knows. Kept apart from the
 * controls in useCameraCapture so that the settings can lock on it.
 */
export function useCaptureState() {
  const { isConnected } = useCamera();
  const { onSessionChange } = useCameraSession();

  /** The last thing the camera said. Null when it has said nothing yet. */
  const reported = useState<CaptureStatus | null>("camera-capture-reported", () => null);
  /** The latest question went unanswered, so `reported` may be out of date. */
  const stale = useState<boolean>("camera-capture-stale", () => false);
  /** At least one question has been asked and has come back, answered or not. */
  const asked = useState<boolean>("camera-capture-asked", () => false);
  /** How the capture this app started has to be stopped, whatever the mode strip says. */
  const route = useState<CaptureRoute | null>("camera-capture-route", () => null);
  const transition = useState<Transition | null>("camera-capture-transition", () => null);
  /** Readings of the file list still to come for the last capture, see useLibrarySync(). */
  const listingsOwed = useState<number>("camera-capture-listings", () => 0);

  onSessionChange("capture", () => {
    reported.value = null;
    stale.value = false;
    asked.value = false;
    route.value = null;
    transition.value = null;
    listingsOwed.value = 0;
  });

  const phase = computed<CapturePhase>(() => {
    if (!isConnected.value) return "unknown";
    if (transition.value) return transition.value.kind;
    return reported.value?.activity ?? "unknown";
  });
  const canStop = computed(
    () => phase.value === "recording" || (phase.value === "unknown" && route.value !== null),
  );
  /** The mode, the format and the timing have to stay as they are. */
  const locked = computed(
    () => canStop.value || ["starting", "stopping", "timed"].includes(phase.value),
  );
  const lockReason = computed(() => {
    if (!locked.value) return null;
    return phase.value === "timed"
      ? "Wait for the photo to finish first."
      : "Stop the recording first.";
  });

  return {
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
  };
}
