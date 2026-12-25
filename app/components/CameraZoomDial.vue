<script setup lang="ts">
import { zoomFraction, zoomLabel, zoomMarksFor } from "~/utils/cameraLabels";

/**
 * The zoom dial, in the column right of the picture, where its scale can stay
 * in view without covering anything.
 *
 * Scrolling over the picture is still the primary control. This shows where you
 * are, offers the marked stops as one-click targets, and can be dragged.
 *
 * With a telephoto converter fitted the numbers include it, as the camera's
 * own zoom does not.
 */
const {
  zoom,
  min,
  max,
  scale,
  known,
  belowRange,
  label,
  fraction,
  busy,
  grab,
  nudgeBy,
  step,
  jumpTo,
  commit,
} = useCameraZoom();

const track = useTemplateRef("track");
const dragging = ref(false);
let lastY = 0;

function onDown(event: PointerEvent) {
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging.value = true;
  grab();
  lastY = event.clientY;
}

function onMove(event: PointerEvent) {
  if (!dragging.value) return;
  const height = track.value?.getBoundingClientRect().height || 1;
  nudgeBy((lastY - event.clientY) / height);
  lastY = event.clientY;
}

function onUp() {
  if (!dragging.value) return;
  dragging.value = false;
  commit();
}

function onKey(event: KeyboardEvent) {
  const { key } = event;
  const by = { ArrowUp: 0.04, ArrowRight: 0.04, ArrowDown: -0.04, ArrowLeft: -0.04 }[key];
  if (by === undefined && key !== "Home" && key !== "End") return;
  event.preventDefault();
  if (by !== undefined) step(by);
  else jumpTo(key === "Home" ? min.value : max.value);
}

/** Ticks are dense enough to read as a scale, sparse enough not to shimmer. */
const TICKS = Array.from({ length: 25 }, (_, i) => i / 24);
const isMarked = (at: number) => marks.value.some((mark) => Math.abs(mark.at - at) < 0.02);
const marks = computed(() =>
  zoomMarksFor(scale.value, max.value).map((mark) => ({
    ...mark,
    at: zoomFraction(mark.zoom, min.value, max.value),
  })),
);
/** The value covers the mark it sits on, unless the camera is not really there. */
const covered = (at: number) =>
  known.value && !belowRange.value && Math.abs(at - fraction.value) < 0.05;
</script>

<template>
  <div class="relative min-h-0 w-14 flex-1 select-none">
    <div
      ref="track"
      role="slider"
      tabindex="0"
      aria-label="Zoom"
      aria-orientation="vertical"
      :aria-valuemin="min * scale"
      :aria-valuemax="max * scale"
      :aria-valuenow="Math.max(zoom, min) * scale"
      :aria-valuetext="label"
      :aria-busy="busy"
      class="absolute inset-0 cursor-ns-resize touch-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
      @pointerdown.prevent="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
      @lostpointercapture="onUp"
      @keydown="onKey"
    />

    <div data-marks class="pointer-events-none absolute inset-0">
      <span
        v-for="at in TICKS"
        :key="at"
        class="absolute right-0 h-px"
        :class="isMarked(at) ? 'w-3 bg-white/80' : 'w-1.5 bg-white/50'"
        :style="{ top: `${(1 - at) * 100}%` }"
      />

      <button
        v-for="{ zoom: stop, label: mark, at } in marks"
        :key="`mark-${stop}`"
        type="button"
        class="pointer-events-auto absolute right-3 flex min-h-6 min-w-6 -translate-y-1/2 items-center justify-center rounded px-1 text-sm tabular-nums text-white/60 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
        :class="covered(at) ? 'invisible' : ''"
        :style="{ top: `${(1 - at) * 100}%` }"
        :aria-label="`Zoom to ${mark}x`"
        @click="jumpTo(stop)"
      >
        {{ mark }}
      </button>
    </div>

    <template v-if="known && !belowRange">
      <span
        class="pointer-events-none absolute right-0 h-0.5 w-4 -translate-y-1/2 rounded-full bg-amber-400 motion-safe:transition-[top] motion-safe:duration-100"
        :style="{ top: `${(1 - fraction) * 100}%` }"
      />
      <span
        class="pointer-events-none absolute right-5 -translate-y-1/2 whitespace-nowrap text-sm font-semibold tabular-nums text-amber-400 motion-safe:transition-[top] motion-safe:duration-100"
        :class="busy ? 'opacity-70' : ''"
        :style="{ top: `${(1 - fraction) * 100}%` }"
      >
        {{ label }}
      </span>
    </template>
    <!-- The camera is not at any point on this dial, so no needle claims it is -->
    <div
      v-else
      class="absolute bottom-0 right-full mr-3 flex w-max items-center gap-3 rounded-lg bg-black/80 p-1 pl-3 text-sm font-medium text-amber-400"
    >
      <span class="py-1 pr-2">{{ belowRange ? label : "Zoom unknown" }}</span>
      <UButton
        v-if="belowRange"
        color="neutral"
        variant="solid"
        size="md"
        :label="`Zoom to ${zoomLabel(min * scale)}`"
        @click="jumpTo(min)"
      />
    </div>
  </div>
</template>
