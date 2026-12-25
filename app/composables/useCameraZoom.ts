import {
  zoomForFraction,
  zoomFraction,
  zoomLabel,
  zoomMaxFor,
  zoomMinFor,
} from "~/utils/cameraLabels";
import { reading } from "~/utils/lunaSettings";

/** No more than one blind write per this while a gesture is running. */
const THROTTLE_MS = 90;
/** A wheel has no "let go", so it is over once the notches stop for this long. */
export const ZOOM_SETTLE_MS = 350;

type Timer = ReturnType<typeof setTimeout> | null;

/**
 * The one gesture there can be. The wheel over the picture and the dial are
 * different components moving the same lens, so they share its timers. Each
 * keeping its own let a finished wheel commit in the middle of a drag.
 */
const gesture = {
  users: 0,
  dragging: false,
  lastWrite: 0,
  trailing: null as Timer,
  settle: null as Timer,
};

function clear(timer: "trailing" | "settle") {
  if (gesture[timer]) clearTimeout(gesture[timer]);
  gesture[timer] = null;
}

/**
 * Zoom as a gesture, shared by everything that can drive it.
 *
 * The first version put the whole interaction inside the dial, which made the
 * dial the only way to zoom. On a desktop that is the wrong primary: the mouse
 * wheel is what people reach for, and it wants to work over the picture itself
 * rather than over a strip at the edge. So the behaviour lives here and the dial
 * becomes one of its inputs rather than its owner.
 *
 * Movement is RELATIVE. Absolute positioning meant a click anywhere on the dial
 * teleported the zoom to wherever you happened to press, which is the single
 * worst thing a fine control can do — you cannot make a small adjustment without
 * first losing your place.
 */
export function useCameraZoom() {
  const { settings, mode, nudgeZoom, setZoom, isSaving, readZoomAndMode } = useCameraSettings();
  const { info } = useCamera();
  const { epoch } = useCameraSession();
  const { scale } = useLens();
  /** A telephoto converter only covers the long lens, so the dial starts there. */
  const min = computed(() => zoomMinFor(scale.value));
  const max = computed(() => zoomMaxFor(info.value?.firmware));

  /** What the gesture is doing, which outranks the camera while it runs. */
  const pending = useState<number | null>("camera-zoom-pending", () => null);

  /** What the camera last confirmed. It has no zoom of zero, so that is no answer. */
  const confirmed = computed(() => Number(reading(settings.value, "zoom_scale") ?? 0) || null);
  const zoom = computed(() => pending.value ?? confirmed.value ?? min.value);
  const known = computed(() => pending.value !== null || confirmed.value !== null);
  /** The camera is still wider than the converter covers. */
  const belowRange = computed(() => known.value && zoom.value < min.value);
  const fraction = computed(() => zoomFraction(zoom.value, min.value, max.value));
  const busy = computed(() => isSaving("zoom_scale"));
  const label = computed(() => {
    if (!known.value) return "Unknown";
    if (belowRange.value) return `Under ${zoomLabel(min.value * scale.value)}`;
    return zoomLabel(zoom.value * scale.value);
  });

  /**
   * Push the value at the camera, but no faster than it can keep up. The
   * trailing timer matters as much as the throttle: without it the last move of
   * a gesture — the one that decides where you stopped — is the one dropped.
   */
  function pushThrottled(next: number) {
    const now = Date.now();
    clear("trailing");
    if (now - gesture.lastWrite >= THROTTLE_MS) {
      gesture.lastWrite = now;
      void nudgeZoom(next);
      return;
    }
    gesture.trailing = setTimeout(
      () => {
        gesture.lastWrite = Date.now();
        void nudgeZoom(pending.value ?? next);
      },
      THROTTLE_MS - (now - gesture.lastWrite),
    );
  }

  /** Take the dial in hand. The wheel keeps out until `commit` lets go. */
  function grab() {
    gesture.dragging = true;
    clear("settle");
  }

  /** Move by a slice of the dial, positive being further in. */
  function nudgeBy(delta: number) {
    if (!known.value) {
      // A relative move needs somewhere to start from
      void readZoomAndMode();
      return;
    }
    const next = zoomForFraction(fraction.value + delta, min.value, max.value);
    if (next === pending.value) return;
    pending.value = next;
    pushThrottled(next);
  }

  /** Jump straight to a marked stop, as clicking a number should. */
  function jumpTo(stop: number) {
    drop();
    void setZoom(stop);
  }

  /** End the gesture and commit where it settled, verified. */
  function commit() {
    const settled = pending.value;
    drop();
    if (settled !== null) void setZoom(settled);
  }

  /** Forget the gesture without committing it. */
  function drop() {
    gesture.dragging = false;
    clear("trailing");
    clear("settle");
    pending.value = null;
  }

  /** Move by a step from something with no "let go": a wheel notch, or a key. */
  function step(delta: number) {
    if (gesture.dragging) return;
    nudgeBy(delta);
    clear("settle");
    gesture.settle = setTimeout(commit, ZOOM_SETTLE_MS);
  }

  /**
   * A wheel notch is ~100px of deltaY on most mice, and trackpads send a stream
   * of small ones. Scaling by 900 makes a notch about a ninth of the range —
   * enough to feel responsive, small enough to land on a value you meant.
   */
  function onWheel(event: WheelEvent) {
    event.preventDefault();
    step(-event.deltaY / 900);
  }

  // The number a gesture was heading for belongs to the mode, the connection
  // and the lens it began with. Some of it has already reached the camera.
  watch(
    [mode, epoch, scale],
    () => {
      if (pending.value === null) return;
      drop();
      void readZoomAndMode();
    },
    { flush: "sync" },
  );

  gesture.users += 1;
  onScopeDispose(() => {
    gesture.users -= 1;
    if (gesture.users > 0) return;
    drop();
  });

  return {
    zoom,
    min,
    max,
    scale,
    known,
    belowRange,
    label,
    fraction,
    busy,
    pending,
    grab,
    nudgeBy,
    step,
    jumpTo,
    commit,
    onWheel,
  };
}
