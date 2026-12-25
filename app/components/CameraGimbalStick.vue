<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { type FrameBox, boxStyle, isInFrame, toFrame } from "~/utils/frameRect";
import { GIMBAL_RANGE } from "~/utils/gimbal";
import { boxFromDrag } from "~/utils/tracking";

/**
 * Pan and tilt by dragging anywhere on the picture.
 *
 * The stick is not parked in a corner, where it would sit on top of other
 * controls: it appears under the pointer once a drag starts and goes away on
 * release. The gimbal takes a speed on both axes at once, so a diagonal is one
 * gesture and a small push is a slow move. The response curve keeps the first
 * half of the travel gentle, because the moves you care about in a shot are
 * the small ones.
 *
 * The left button steers, and a double-click has the camera pick a subject to
 * follow. Focusing has the right button to itself: a
 * click focuses on that spot, a drag focuses on the box it draws and has the
 * gimbal follow what is in it. After "Draw a box"
 * in the tracking menu, the next left drag draws the box and the gimbal stays
 * still.
 *
 * The arrow keys drive the same vector (Shift for full speed), but only while
 * no other control has the focus and nothing is open over the picture.
 */
const { ready, acting, inputEpoch, claim, yieldOwner, steer, release } = useGimbal();
const { selecting, trackBox, trackAuto, rejectBox } = useTracking();
const { focusAt, focusBoxed } = useTapFocus();
const learned = useFocusLearned();
const { hasFrame } = useLiveView();
const { enabled: webcamOn } = useWebcam();
const frame = useFrameSize();

/** Webcam mode shows its picture in OBS, so there is none here to wait for. */
const live = computed(() => ready.value && (hasFrame.value || webcamOn.value));

/** Pointer travel, in px, that counts as full speed. */
const RADIUS = 48;
/** How far the knob drawing can travel from the centre of the ring, in px. */
const KNOB_TRAVEL = 32;
/** Pointer travel, in px, before a press becomes a drag. */
const DEADZONE = 6;
/** Exponent of the response curve: 1 is linear, higher is gentler near the centre. */
const CURVE = 1.6;
const shape = (n: number): number => Math.sign(n) * Math.abs(n) ** CURVE * GIMBAL_RANGE;

const layer = useTemplateRef("layer");
const rect = usePictureRect(layer);
/** What the press in progress is for, settled when it starts. */
const press = ref<"steer" | "track" | "focus" | null>(null);
const engaged = ref(false);
const origin = ref({ x: 0, y: 0 });
const knob = ref({ x: 0, y: 0 });
/** Where a drag that draws a box has got to. Null while steering, and before it moves. */
const corner = ref<{ x: number; y: number } | null>(null);
/** The buttons that were down when the press started. */
let buttons = 0;
/** Left clicks in a row that did not steer. The browser counts drags as clicks too. */
let stillClicks = 0;

const drawn = computed(() => {
  if (!corner.value || !rect.value) return null;
  return boxFromDrag(toFrame(origin.value, rect.value), toFrame(corner.value, rect.value));
});

function local(event: PointerEvent) {
  const box = layer.value?.getBoundingClientRect();
  return box ? { x: event.clientX - box.left, y: event.clientY - box.top } : null;
}

/**
 * Whether this gesture may steer. It is asked once, when the gesture starts:
 * ending tracking costs a command, and a refusal stands until the next press.
 */
let grant: "none" | "asking" | "given" | "refused" = "none";
let gesture = 0;
let pointer: number | null = null;

/** What the hand is asking for right now, or null once everything is let go. */
function wanted(): { pan: number; tilt: number } | null {
  // Screen y grows downwards; tilt is positive looking up
  if (engaged.value) return { pan: shape(knob.value.x), tilt: shape(-knob.value.y) };
  return held.size > 0 ? fromKeys() : null;
}

const ungranted = () => grant === "none";

async function apply() {
  if (!wanted()) {
    letGo();
    return;
  }
  if (ungranted()) {
    grant = "asking";
    const mine = gesture;
    const taken = await claim("manual");
    if (mine !== gesture) {
      if (taken && ungranted()) yieldOwner("manual");
      return;
    }
    grant = taken ? "given" : "refused";
  }
  const now = wanted();
  if (grant === "given" && now) steer(now.pan, now.tilt);
}

function letGo() {
  gesture++;
  if (grant === "given") {
    release();
    yieldOwner("manual");
  }
  grant = "none";
}

/** Control-click is how a Mac with one button says right-click. */
function pressFor(event: PointerEvent) {
  if (event.button === 2 || (event.button === 0 && event.ctrlKey)) return "focus";
  if (event.button !== 0) return null;
  return selecting.value ? "track" : "steer";
}

function onDown(event: PointerEvent) {
  if (!live.value || acting.value || press.value || !event.isPrimary) return;
  const kind = pressFor(event);
  if (!kind) return;
  const at = local(event);
  if (!at) return;
  // Otherwise the drag starts a text selection across the viewfinder. It also
  // keeps the browser from moving the focus here, which the arrow keys need.
  event.preventDefault();
  layer.value?.focus({ preventScroll: true });
  layer.value?.setPointerCapture(event.pointerId);
  pointer = event.pointerId;
  origin.value = at;
  press.value = kind;
  buttons = event.buttons;
  engaged.value = false;
  corner.value = null;
}

function onMove(event: PointerEvent) {
  if (!press.value || event.pointerId !== pointer) return;
  if ((event.buttons & buttons) === 0) {
    dropPointer();
    return;
  }
  const at = local(event);
  if (!at) return;
  const moved = Math.hypot(at.x - origin.value.x, at.y - origin.value.y) >= DEADZONE;
  if (press.value !== "steer") {
    if (corner.value || moved) corner.value = at;
    return;
  }
  let dx = (at.x - origin.value.x) / RADIUS;
  let dy = (at.y - origin.value.y) / RADIUS;
  const length = Math.hypot(dx, dy);
  if (!engaged.value) {
    if (!moved) return;
    engaged.value = true;
  }
  if (length > 1) {
    dx /= length;
    dy /= length;
  }
  knob.value = { x: dx, y: dy };
  void apply();
}

/** A real release, as opposed to the pointer being taken away. */
function onRelease(event: PointerEvent) {
  if (!press.value || event.pointerId !== pointer) return;
  const kind = press.value;
  const box = drawn.value;
  stillClicks = kind === "steer" && !engaged.value ? stillClicks + 1 : 0;
  dropPointer();
  if (kind === "track") {
    if (box) void trackBox(box);
    else rejectBox();
  } else if (kind === "focus") {
    focus(box);
  }
}

function onDoubleClick() {
  if (stillClicks >= 2 && !acting.value) void trackAuto();
  stillClicks = 0;
}

/**
 * A box says "this is my subject", so it is focused on and followed. Each stands
 * on its own if the camera refuses the other. A drag too thin to be a box still
 * says where to focus.
 */
function focus(box: FrameBox | null) {
  if (!rect.value || !frame.value) return;
  const spot = toFrame(origin.value, rect.value);
  if (box) {
    void focusBoxed(box);
    void trackBox(box);
  } else if (isInFrame(spot)) void focusAt(spot, frame.value);
  else return;
  learned.value = true;
}

function onLost(event: PointerEvent) {
  if (event.pointerId === pointer) dropPointer();
}

function dropPointer() {
  const steering = engaged.value;
  pointer = null;
  corner.value = null;
  press.value = null;
  engaged.value = false;
  knob.value = { x: 0, y: 0 };
  if (steering) void apply();
}

const KEY_SPEED = 45;
const held = new Set<string>();
let fast = false;

function fromKeys() {
  const speed = fast ? GIMBAL_RANGE : KEY_SPEED;
  const pan = (held.has("ArrowRight") ? 1 : 0) - (held.has("ArrowLeft") ? 1 : 0);
  const tilt = (held.has("ArrowUp") ? 1 : 0) - (held.has("ArrowDown") ? 1 : 0);
  return { pan: pan * speed, tilt: tilt * speed };
}

const OPEN_LAYERS =
  '[data-camera-layer], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function arrowsAreOurs(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return false;
  const focused = document.activeElement;
  if (focused && focused !== document.body && focused !== layer.value) return false;
  return document.querySelector(OPEN_LAYERS) === null;
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === "Escape" && selecting.value && !event.defaultPrevented) {
    selecting.value = false;
    return;
  }
  if (!event.key.startsWith("Arrow") || !live.value || !arrowsAreOurs(event)) return;
  event.preventDefault();
  // A key held since before a recenter or a handover needs a fresh press
  if (acting.value || (event.repeat && !held.has(event.key))) return;
  fast = event.shiftKey;
  held.add(event.key);
  void apply();
}

function onKeyUp(event: KeyboardEvent) {
  if (!held.delete(event.key)) return;
  fast = event.shiftKey;
  void apply();
}

/** Everything held is let go, and only a fresh press steers again. */
function drop() {
  held.clear();
  dropPointer();
  letGo();
}

watch(inputEpoch, drop, { flush: "sync" });
watch(live, (now) => {
  if (!now) drop();
});
watch(selecting, (now) => {
  if (!now && press.value === "track") dropPointer();
});

useEventListener(window, "keydown", onKeyDown);
useEventListener(window, "keyup", onKeyUp);
// Whatever is released while the window is in the background is never reported
useEventListener(window, "blur", drop);
useEventListener(document, "visibilitychange", () => {
  if (document.visibilityState === "hidden") drop();
});
onBeforeUnmount(drop);
</script>

<template>
  <div
    v-if="live"
    ref="layer"
    role="application"
    tabindex="0"
    aria-label="Picture: drag to pan and tilt, double-click to track a subject the camera picks, right-click to focus, right-drag a box to focus on a subject and track it, or steer with the arrow keys"
    class="absolute inset-0 touch-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
    :class="
      selecting || press === 'focus'
        ? 'cursor-crosshair'
        : engaged
          ? 'cursor-grabbing'
          : 'cursor-grab'
    "
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onRelease"
    @pointercancel="onLost"
    @lostpointercapture="onLost"
    @dblclick="onDoubleClick"
    @contextmenu.prevent
  >
    <div
      v-if="drawn && rect"
      class="pointer-events-none absolute rounded-md border-2"
      :class="press === 'focus' ? 'border-amber-400 bg-amber-400/10' : 'border-white bg-white/10'"
      :style="boxStyle(drawn, rect)"
    />
    <div
      v-if="engaged"
      class="pointer-events-none absolute size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/50 bg-black/40 backdrop-blur-sm"
      :style="{ left: `${origin.x}px`, top: `${origin.y}px` }"
    >
      <span class="absolute inset-x-1/2 top-2 h-1.5 w-px bg-white/30" />
      <span class="absolute inset-x-1/2 bottom-2 h-1.5 w-px bg-white/30" />
      <span class="absolute inset-y-1/2 left-2 h-px w-1.5 bg-white/30" />
      <span class="absolute inset-y-1/2 right-2 h-px w-1.5 bg-white/30" />
      <span
        class="absolute left-1/2 top-1/2 size-8 rounded-full border border-white/60 bg-white/15 shadow"
        :style="{
          transform: `translate(calc(-50% + ${knob.x * KNOB_TRAVEL}px), calc(-50% + ${knob.y * KNOB_TRAVEL}px))`,
        }"
      />
    </div>
  </div>
</template>
