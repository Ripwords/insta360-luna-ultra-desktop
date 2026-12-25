<script setup lang="ts">
import { useEventListener } from "@vueuse/core";
import { boxStyle } from "~/utils/frameRect";
import { FRAMING_GRID } from "~/utils/tracking";

/**
 * What the camera is following and where it was told to focus, drawn over the
 * picture. While a subject is held the framing grid can be opened on top: a
 * point on it is where the camera should keep the subject.
 */
const {
  sample,
  active,
  error: trackError,
  dismissError,
  framing,
  composing,
  compose,
} = useTracking();
const { mark, error: focusError, clear: clearFocus } = useTapFocus();
const { hasFrame } = useLiveView();
const { mode } = useCameraSettings();
useTrackingFeed();

// A square left from another picture or mode would point at nothing
watch([hasFrame, mode], clearFocus);

const layer = useTemplateRef("layer");
const rect = usePictureRect(layer);

const subject = computed(() =>
  rect.value && sample.value.box ? boxStyle(sample.value.box, rect.value) : null,
);
const focus = computed(() =>
  rect.value && mark.value ? boxStyle(mark.value.box, rect.value) : null,
);
const picture = computed(() =>
  rect.value ? boxStyle({ x: 0, y: 0, w: 1, h: 1 }, rect.value) : null,
);

const FOCUS_COLOR = {
  sending: "border-white/70",
  sent: "border-amber-400",
  failed: "border-error",
};

/** Long enough to read, then out of the way of the shot. */
const ERROR_MS = 6000;
function dismissLater(error: Ref<string | null>, dismiss: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(error, (message) => {
    clearTimeout(timer);
    if (message) timer = setTimeout(dismiss, ERROR_MS);
  });
  onScopeDispose(() => clearTimeout(timer));
}
dismissLater(trackError, dismissError);
dismissLater(focusError, () => (focusError.value = null));

const gridOpen = computed(() => active.value && framing.value && picture.value !== null);
const grid = useTemplateRef("grid");
watch(
  gridOpen,
  (open) => {
    if (open) grid.value?.querySelector<HTMLElement>("[data-middle]")?.focus();
  },
  { flush: "post" },
);

/** The rail's own button toggles the grid, so it is not an outside press. */
useEventListener(
  window,
  "pointerdown",
  (event) => {
    if (!gridOpen.value) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest("[data-framing-point], [data-framing-trigger]")) framing.value = false;
  },
  { capture: true },
);
useEventListener(window, "keydown", (event) => {
  if (event.key !== "Escape" || !gridOpen.value || event.defaultPrevented) return;
  event.preventDefault();
  framing.value = false;
});

async function hold(point: (typeof FRAMING_GRID)[number]) {
  if (await compose({ x: point.x, y: point.y })) framing.value = false;
}
</script>

<template>
  <div ref="layer" class="pointer-events-none absolute inset-0 z-10">
    <div
      v-if="active && subject"
      class="absolute rounded-md border-2"
      :class="sample.state === 'lost' ? 'border-dashed border-warning' : 'border-success'"
      :style="subject"
      data-testid="track-box"
    />
    <div
      v-if="focus"
      class="absolute rounded-sm border-2 transition-colors"
      :class="FOCUS_COLOR[mark!.state]"
      :style="focus"
      data-testid="focus-mark"
    />
    <!-- Covers the whole viewfinder, so a press beside the points only closes it -->
    <div
      v-if="gridOpen && picture"
      ref="grid"
      data-camera-layer
      role="group"
      aria-label="Where to keep the subject"
      class="pointer-events-auto absolute inset-0"
    >
      <div class="absolute" :style="picture">
        <button
          v-for="point in FRAMING_GRID"
          :key="point.label"
          type="button"
          data-framing-point
          :data-middle="point.label === 'Middle centre' ? '' : undefined"
          class="absolute flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/70 bg-black/60 text-white transition-colors hover:bg-black/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white aria-disabled:opacity-60"
          :style="{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }"
          :aria-label="`Keep the subject at ${point.label}`"
          :aria-disabled="composing"
          @click="hold(point)"
        >
          <span class="size-2 rounded-full bg-white" />
        </button>
      </div>
    </div>
  </div>
</template>
