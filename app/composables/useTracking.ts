import { errorMessage } from "~/utils/errorMessage";
import type { FrameBox, Point } from "~/utils/frameRect";
import {
  cancelTracking,
  closeAutoTracking,
  decodeTrackSample,
  openTracking,
  setTrackComposition,
  startAutoTracking,
  type TrackSample,
} from "~/utils/tracking";

/** Samples come with every frame, so this long without one means it is over. */
export const TRACK_STALE_MS = 1000;

/** How long to wait for the first sample before saying the camera found nothing. */
export const TRACK_START_MS = 3000;

const IDLE: TrackSample = { state: "idle", box: null };

let staleTimer: ReturnType<typeof setTimeout> | null = null;
let startTimer: ReturnType<typeof setTimeout> | null = null;
/** A start answered after a stop, or after a newer start, no longer counts. */
let attempt = 0;
let stopping: Promise<boolean> | null = null;
/** Until then, samples are taken for the last ones of what was just cancelled. */
let leftoversUntil = 0;

const clear = (timer: ReturnType<typeof setTimeout> | null) => {
  if (timer) clearTimeout(timer);
  return null;
};

/**
 * Deep Track: draw a box around a subject, or let the camera pick one, and the
 * gimbal keeps it framed.
 *
 * What is shown comes only from the camera's own samples. Its reply to a
 * command says the request parsed, never that a subject was found.
 */
export function useTracking() {
  const gimbal = useGimbal();
  const { ready } = gimbal;

  const sample = useState<TrackSample>("track-sample", () => IDLE);
  /** The next drag on the picture draws a box instead of steering. */
  const selecting = useState<boolean>("track-selecting", () => false);
  /** The framing grid is open over the picture. */
  const framing = useState<boolean>("track-framing", () => false);
  const composing = useState<boolean>("track-composing", () => false);
  /** Asked for, and not confirmed by a sample yet. */
  const starting = useState<boolean>("track-starting", () => false);
  /** Auto detection runs until it is closed, even with no subject in sight. */
  const auto = useState<boolean>("track-auto", () => false);
  /** Why nothing is being tracked. A subject in sight settles it. */
  const startError = useState<string | null>("track-error", () => null);
  /** Why a Stop or a framing did not take. Samples say nothing about that. */
  const actionError = useState<string | null>("track-action-error", () => null);
  const error = computed(() => actionError.value ?? startError.value);

  const active = computed(() => sample.value.state !== "idle");

  function dismissError() {
    startError.value = null;
    actionError.value = null;
  }

  function lost() {
    sample.value = IDLE;
    framing.value = false;
    // Auto detection goes on looking, and would steer at the next subject
    if (!auto.value && !starting.value) gimbal.yieldOwner("tracking");
  }

  function forget() {
    attempt++;
    leftoversUntil = 0;
    staleTimer = clear(staleTimer);
    startTimer = clear(startTimer);
    starting.value = false;
    auto.value = false;
    lost();
  }

  function receive(body: Uint8Array) {
    const next = decodeTrackSample(body);
    if (next.state === "idle") {
      leftoversUntil = 0;
      staleTimer = clear(staleTimer);
      lost();
      return;
    }
    if (Date.now() < leftoversUntil) return;
    sample.value = next;
    staleTimer = clear(staleTimer);
    startTimer = clear(startTimer);
    starting.value = false;
    startError.value = null;
    staleTimer = setTimeout(lost, TRACK_STALE_MS);
    // Tracking can also be started on the camera's own screen
    if (gimbal.owner.value !== "tracking" && !stopping) void adopt();
  }

  async function adopt() {
    await gimbal.claim("tracking");
    if (!active.value && !auto.value && !starting.value) gimbal.yieldOwner("tracking");
  }

  async function begin(action: () => Promise<void>, detects: boolean) {
    if (!ready.value) return;
    const mine = ++attempt;
    selecting.value = false;
    startTimer = clear(startTimer);
    dismissError();
    starting.value = true;
    auto.value = detects;
    leftoversUntil = 0;
    try {
      if (!(await gimbal.claim("tracking"))) throw new Error("The gimbal is still in use.");
      if (attempt !== mine) {
        if (!active.value && !starting.value) gimbal.yieldOwner("tracking");
        return;
      }
      await action();
    } catch (cause) {
      if (attempt !== mine) return;
      startError.value = errorMessage(cause, "Tracking did not start");
      starting.value = false;
      auto.value = false;
      if (!active.value) gimbal.yieldOwner("tracking");
      return;
    }
    // A sample may have confirmed it while the reply was on its way
    if (attempt !== mine || !starting.value) return;
    startTimer = setTimeout(() => {
      starting.value = false;
      if (auto.value) return;
      startError.value = "The camera found nothing to track there.";
      gimbal.yieldOwner("tracking");
    }, TRACK_START_MS);
  }

  const trackBox = (box: FrameBox) => begin(() => openTracking(box), false);
  const trackAuto = () => begin(startAutoTracking, true);

  async function end(): Promise<boolean> {
    const wasAuto = auto.value;
    attempt++;
    selecting.value = false;
    startTimer = clear(startTimer);
    starting.value = false;
    dismissError();
    const failed: unknown[] = [];
    if (wasAuto) await closeAutoTracking().catch((cause: unknown) => failed.push(cause));
    await cancelTracking().catch((cause: unknown) => failed.push(cause));
    if (failed.length) {
      actionError.value = errorMessage(failed[0], "Tracking did not stop");
      return false;
    }
    forget();
    leftoversUntil = Date.now() + TRACK_STALE_MS;
    return true;
  }

  /** True once the camera took it. Pressing again while it is on its way changes nothing. */
  function stop(): Promise<boolean> {
    stopping ??= end().finally(() => {
      stopping = null;
    });
    return stopping;
  }

  gimbal.registerOwner("tracking", stop);

  /** Hold the subject at one of the grid points while the camera follows it. */
  async function compose(point: Point): Promise<boolean> {
    if (composing.value) return false;
    composing.value = true;
    actionError.value = null;
    try {
      await setTrackComposition(point);
      return true;
    } catch (cause) {
      actionError.value = errorMessage(cause, "The camera did not take that framing");
      return false;
    } finally {
      composing.value = false;
    }
  }

  /** A drag that was meant as a box but came out too small to hold a subject. */
  function rejectBox() {
    startError.value = "That box is too small. Draw a bigger one around the subject.";
  }

  return {
    ready,
    sample,
    active,
    selecting,
    framing,
    composing,
    starting,
    auto,
    error,
    dismissError,
    rejectBox,
    receive,
    forget,
    trackBox,
    trackAuto,
    stop,
    compose,
  };
}

/** Feeds the shared state from the camera. Mounted once, by the overlay. */
export function useTrackingFeed() {
  const { ready, selecting, framing, dismissError, receive, forget } = useTracking();
  const { hasFrame } = useLiveView();
  const { mode } = useCameraSettings();

  useCameraEvents((event) => {
    if (event.kind === "track") receive(Uint8Array.from(event.body));
  });

  function putDown() {
    selecting.value = false;
    framing.value = false;
  }

  watch(ready, (now) => {
    if (now) return;
    forget();
    putDown();
    dismissError();
  });
  // Both are drawn on the picture, and the picture just changed or went away
  watch([hasFrame, mode], putDown);
  onScopeDispose(() => {
    forget();
    putDown();
  });
}
