<script setup lang="ts">
import { createReusableTemplate, useElementBounding, useEventListener, useNow } from "@vueuse/core";
import {
  DropdownMenuItemIndicator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  SliderRange,
  SliderRoot,
  SliderThumb,
  SliderTrack,
} from "reka-ui";
import { dialogOpen } from "~/utils/dialogOpen";
import { ease, MOVE_CURVES, MOVE_MIN_SECONDS, type MoveCurve } from "~/utils/gimbalMove";

/**
 * A camera move from A to B: its button in the rail, and a bar along the foot
 * of the picture. The picture stays in sight and can be dragged while the bar
 * is open, because that is how A and B are aimed.
 *
 * The bar is no dialog. The arrow keys steer only while no dialog is open.
 */
const {
  a,
  b,
  here,
  state,
  active,
  seconds,
  curve,
  shortest,
  comfortable,
  longest,
  zooms,
  markA,
  markB,
  look,
  tryMove,
  recordMove,
  stop,
  dismiss,
  clear,
  swap,
} = useGimbalMove();
const { recording: cameraRecording } = useCameraCapture();
const { selecting } = useTracking();
const { hasFrame } = useLiveView();

const open = useState<boolean>("gimbal-move-open", () => false);

const PICTURE = '[role="application"]';
const picture = shallowRef<HTMLElement | null>(null);
const { left, bottom, width, update } = useElementBounding(picture);
function findPicture() {
  picture.value = document.querySelector<HTMLElement>(PICTURE);
  update();
}
onMounted(findPicture);
watch([open, hasFrame], findPicture, { flush: "post" });

const root = useTemplateRef("root");
const bar = useTemplateRef("bar");

const focusInBar = () => bar.value?.contains(document.activeElement) ?? false;
const focusMain = () => bar.value?.querySelector<HTMLElement>("[data-main]")?.focus();

function toggle(event: MouseEvent) {
  if (active.value) return;
  if (open.value) return close();
  dismiss();
  open.value = true;
  // A press of the keyboard, which has to find its way to the bar
  if (event.detail === 0) void nextTick(() => nextTick(focusMain));
}

function close() {
  if (focusInBar()) root.value?.querySelector("button")?.focus();
  open.value = false;
  dismiss();
}

const step = computed(() => {
  if (active.value) return "running";
  if (!a.value) return "a";
  return b.value ? "ready" : "b";
});

const minimum = computed(() => shortest.value ?? MOVE_MIN_SECONDS);
const [DefineCurveLine, CurveLine] = createReusableTemplate<{ name: MoveCurve }>();
const curves = Object.keys(MOVE_CURVES) as MoveCurve[];
// Same speed scale for every line, so a faster peak is taller too.
const lines = Object.fromEntries(
  curves.map((name) => [
    name,
    Array.from({ length: 65 }, (_, i) => `${2 + i / 2},${18 - 8 * ease(i / 64, name).v}`).join(" "),
  ]),
);
const curveLabel = computed(() => `Speed curve: ${curve.value}`);
const guide = computed(() => {
  const time = comfortable.value;
  if (
    time === null ||
    time < minimum.value ||
    time > longest.value ||
    minimum.value === longest.value
  )
    return null;
  return ((time - minimum.value) / (longest.value - minimum.value)) * 100;
});
const advice = computed(() => {
  const time = comfortable.value;
  if (time === null || seconds.value >= time) return;
  return time > longest.value
    ? "Fast for this framing. Try a shorter move or zoom out."
    : `Fast for this framing. Try ${time} s or longer.`;
});

// The button that was pressed goes away with its step or its point, so the focus moves on
watch([step, () => !a.value, () => !b.value], () => {
  if (focusInBar()) void nextTick(focusMain);
});

const points = computed(() =>
  (["a", "b"] as const).map((end) => {
    const now = state.value;
    const point = { a, b }[end].value;
    return {
      end,
      name: end === "a" ? ("A" as const) : ("B" as const),
      isSet: point !== null,
      picture: point?.picture,
      here: here.value === end,
      pending: now.at === "asking" && now.end === end,
      fresh:
        now.at === "marked" && now.end === end
          ? now.again
            ? ("updated" as const)
            : ("set" as const)
          : null,
      next: step.value === end,
    };
  }),
);
const announced = computed(() => {
  const point = points.value.find(({ fresh }) => fresh);
  return point ? `${point.name} ${point.fresh}` : "";
});

const note = computed(() => {
  const now = state.value;
  if (now.at === "failed") return { text: now.reason, warn: true };
  if (now.at === "unchanged") return { text: now.reason, warn: false };
  if (step.value === "a")
    return {
      text: "Aim at the start of the move.",
      warn: false,
    };
  if (step.value === "b") return { text: "Now aim at the end of the move.", warn: false };
  if (now.at === "done")
    return {
      text: now.recorded ? "Recorded. The video is on the camera." : "That was the move.",
      warn: false,
    };
  if (now.at === "stopped") return { text: "Stopped.", warn: false };
  if (zooms.value) return { text: "The zoom changes along with the move.", warn: false };
  return null;
});

const now = useNow({ interval: 100 });
const progress = computed(() => {
  if (state.value.at !== "moving") return null;
  const { since, ms } = state.value;
  const passed = Math.min(ms, Math.max(0, now.value.getTime() - since));
  return { percent: (passed / ms) * 100, left: Math.ceil((ms - passed) / 1000) };
});

const doing = computed(() => {
  const now = state.value;
  switch (now.at) {
    case "looking":
      return `Going to ${now.end.toUpperCase()}`;
    case "preparing":
      return "Going to A…";
    case "starting":
      return "Starting the recording…";
    case "moving":
      if (now.preview) return `Going to ${now.preview.toUpperCase()}`;
      return now.recording ? "Recording the move" : "Moving to B";
    default:
      return "Stopping…";
  }
});

// Ahead of the picture's own listener, which clears `selecting` on the same key
useEventListener(
  window,
  "keydown",
  (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || dialogOpen()) return;
    if (active.value) {
      event.preventDefault();
      void stop();
    } else if (open.value && !selecting.value) {
      event.preventDefault();
      close();
    }
  },
  { capture: true },
);

useEventListener(
  window,
  "pointerdown",
  (event: PointerEvent) => {
    if (!active.value || event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest(PICTURE)) void stop();
  },
  { capture: true },
);
</script>

<template>
  <DefineCurveLine v-slot="{ name }">
    <svg
      aria-hidden="true"
      viewBox="0 0 36 20"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <polyline :points="lines[name]" />
    </svg>
  </DefineCurveLine>
  <div ref="root">
    <UTooltip text="Point-to-point" :content="{ side: 'right' }">
      <UButton
        icon="i-lucide-route"
        color="neutral"
        size="md"
        :variant="open ? 'solid' : 'ghost'"
        :class="open ? '' : 'text-white/70 hover:bg-white/15 hover:text-white active:bg-white/15'"
        aria-label="Point-to-point"
        :aria-expanded="open"
        :aria-disabled="active"
        @click="toggle"
      />
    </UTooltip>

    <Teleport to="body">
      <div
        v-if="open && width > 0"
        class="dark pointer-events-none fixed flex justify-center scheme-dark"
        :style="{ left: `${left}px`, top: `${bottom}px`, width: `${width}px` }"
      >
        <div
          ref="bar"
          role="group"
          aria-label="Point-to-point"
          class="pointer-events-auto absolute bottom-2 flex max-w-[calc(100%-1rem)] flex-col gap-1 rounded-lg bg-neutral-900/95 p-1 text-sm text-white"
        >
          <div v-if="step === 'running'" class="flex w-80 max-w-full items-center gap-3 pl-2.5">
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span
                  v-if="state.at === 'moving' && state.recording"
                  class="size-2.5 shrink-0 rounded-full bg-red-500 motion-safe:animate-pulse"
                />
                <p role="status" class="min-w-0 flex-1">{{ doing }}</p>
                <span v-if="progress" class="shrink-0 tabular-nums text-white/70">
                  {{ progress.left }} s
                </span>
              </div>
              <div
                v-if="progress"
                role="progressbar"
                aria-label="How far the move is"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="Math.round(progress.percent)"
                class="mt-1.5 h-1 overflow-hidden rounded-full bg-white/20"
              >
                <div class="h-full bg-white" :style="{ width: `${progress.percent}%` }" />
              </div>
            </div>
            <UButton
              v-if="state.at !== 'finishing'"
              data-main
              icon="i-lucide-square"
              label="Stop"
              color="neutral"
              @click="stop"
            />
          </div>

          <div v-else class="flex items-center" :class="width < 580 ? 'flex-col gap-1' : 'gap-3'">
            <div class="flex shrink-0 items-center gap-1">
              <template v-for="{ end, ...point } in points" :key="end">
                <UTooltip v-if="end === 'b'" text="Swap A and B" :content="{ side: 'top' }">
                  <UButton
                    icon="i-lucide-arrow-right-left"
                    color="neutral"
                    variant="ghost"
                    aria-label="Swap A and B"
                    :disabled="step !== 'ready' || state.at === 'asking'"
                    @click="swap"
                  />
                </UTooltip>
                <CameraMovePoint
                  v-bind="point"
                  @set="end === 'a' ? markA() : markB()"
                  @go="look(end)"
                  @clear="clear(end)"
                />
              </template>
            </div>
            <p role="status" class="sr-only">{{ announced }}</p>
            <div class="w-106 max-w-full min-w-0">
              <div class="flex min-h-10 items-center gap-2">
                <UIcon
                  v-if="note?.warn"
                  name="i-lucide-triangle-alert"
                  class="size-4 shrink-0 text-amber-400"
                />
                <p role="status" class="min-w-0 flex-1">
                  {{ note?.text ?? "How long the move takes" }}
                </p>
                <UButton
                  icon="i-lucide-x"
                  color="neutral"
                  variant="ghost"
                  aria-label="Close point-to-point"
                  @click="close"
                />
              </div>
              <div class="flex items-center gap-2">
                <!-- Nuxt UI's slider names its thumb "Thumb" and takes no other name -->
                <SliderRoot
                  :model-value="[seconds]"
                  :disabled="step !== 'ready'"
                  :min="minimum"
                  :max="longest"
                  class="relative flex h-8 min-w-0 flex-1 touch-none items-center data-disabled:opacity-40"
                  @update:model-value="$event && (seconds = $event[0]!)"
                >
                  <SliderTrack class="relative h-1 grow rounded-full bg-white/25">
                    <SliderRange class="absolute h-full rounded-full bg-white" />
                  </SliderTrack>
                  <!-- The thumb centre travels between two half-thumb insets. -->
                  <span
                    v-if="guide !== null"
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-x-2 bottom-0.5 h-1.5"
                  >
                    <span
                      class="absolute h-full w-0.5 -translate-x-1/2 rounded-full bg-white/80"
                      :style="{ left: `${guide}%` }"
                    />
                  </span>
                  <SliderThumb
                    aria-label="How long the move takes"
                    :aria-valuetext="
                      advice ? `${seconds} seconds. ${advice}` : `${seconds} seconds`
                    "
                    class="block size-4 rounded-full bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  />
                </SliderRoot>
                <UTooltip :text="advice" :content="{ side: 'top', sideOffset: 56 }">
                  <span
                    class="min-w-9 shrink-0 whitespace-nowrap tabular-nums"
                    :class="advice ? 'cursor-help text-amber-400' : ''"
                    :tabindex="advice ? 0 : undefined"
                    >{{ seconds }} s</span
                  >
                </UTooltip>
                <UDropdownMenu
                  :disabled="step !== 'ready'"
                  :content="{ side: 'top' }"
                  :ui="{ content: 'dark' }"
                >
                  <UTooltip
                    :text="curveLabel"
                    :content="{ side: 'top', sideOffset: 56 }"
                    ignore-non-keyboard-focus
                  >
                    <UButton
                      :aria-label="curveLabel"
                      color="neutral"
                      variant="ghost"
                      class="h-8 shrink-0 px-1.5 hover:bg-white/15 data-[state=open]:bg-white/15"
                      :disabled="step !== 'ready'"
                    >
                      <CurveLine :name="curve" class="w-7" />
                    </UButton>
                  </UTooltip>
                  <template #content-top>
                    <DropdownMenuRadioGroup
                      v-model="curve"
                      aria-label="Speed curve"
                      class="w-44 p-1"
                    >
                      <DropdownMenuRadioItem
                        v-for="name in curves"
                        :key="name"
                        :value="name"
                        class="flex cursor-default items-center gap-3 rounded-md px-2 py-2 text-sm text-default outline-none select-none data-highlighted:bg-elevated data-highlighted:text-highlighted"
                      >
                        <CurveLine :name class="w-9" />
                        <span class="flex-1">{{ name }}</span>
                        <DropdownMenuItemIndicator>
                          <UIcon name="i-lucide-check" class="block size-4" />
                        </DropdownMenuItemIndicator>
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </template>
                </UDropdownMenu>
                <UButton
                  :data-main="step === 'ready' ? '' : undefined"
                  :label="cameraRecording ? 'Start move' : 'Record move'"
                  color="neutral"
                  :disabled="step !== 'ready'"
                  @click="cameraRecording ? tryMove() : recordMove()"
                >
                  <template v-if="!cameraRecording" #leading>
                    <span class="size-2.5 rounded-full bg-red-500" />
                  </template>
                </UButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
