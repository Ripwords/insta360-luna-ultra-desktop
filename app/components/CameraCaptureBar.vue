<script setup lang="ts">
/**
 * The deck under the picture: the modes, the settings of the chosen mode (the
 * slot) and the shutter under the zoom. Its shape follows what a press would
 * do: a red disc to record, a square to stop, or a plain shutter for stills.
 */
const {
  modes,
  modeId,
  current,
  isPhoto,
  recording,
  busy,
  error,
  notice,
  phase,
  stale,
  canStop,
  locked,
  selectMode,
  trigger,
} = useCameraCapture();

/** A press that would do nothing. Never true while there is something to stop. */
const waiting = computed(
  () => !canStop.value && (busy.value || ["starting", "stopping", "timed"].includes(phase.value)),
);

const action = computed(() => {
  if (canStop.value || phase.value === "stopping") return "Stop recording";
  return isPhoto.value ? "Take photo" : "Start recording";
});

/** One line for what is going on. It only changes when that does, not every second. */
const progress = computed(() => {
  if (phase.value === "starting") return "Starting…";
  if (phase.value === "stopping") return "Stopping…";
  if (stale.value) {
    return recording.value
      ? "Recording when last heard from. The camera is not answering."
      : "The camera is not saying whether it is recording.";
  }
  if (phase.value === "timed") return "Taking the photo…";
  if (recording.value) return "Recording";
  return notice.value ?? "";
});

/** Recording shows as the running clock and the shutter's square, so it is only said here. */
const quiet = computed(() => progress.value === "Recording");

/** On a phone the modes are one row that scrolls, with the current one in the middle. */
const row = useTemplateRef("row");
function showCurrent() {
  const chosen = row.value?.querySelector<HTMLElement>("[aria-pressed='true']");
  if (!row.value || !chosen) return;
  row.value.scrollLeft = chosen.offsetLeft - (row.value.clientWidth - chosen.offsetWidth) / 2;
}
onMounted(showCurrent);
watch(modeId, showCurrent, { flush: "post" });

/** Holding Enter must not press the shutter again and again. */
const onKeydown = (event: KeyboardEvent) => event.repeat && event.preventDefault();
</script>

<template>
  <div
    class="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2.5 max-sm:-ml-10"
  >
    <div class="min-w-0">
      <h2 class="sr-only">{{ current.label }} settings</h2>
      <div
        ref="row"
        role="group"
        aria-label="Capture mode"
        class="relative -ml-2.5 flex gap-x-1 max-sm:overflow-x-auto max-sm:scrollbar-none sm:flex-wrap"
      >
        <button
          v-for="mode in modes"
          :key="mode.id"
          type="button"
          class="min-h-8 shrink-0 rounded-md px-2.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-300"
          :class="[
            mode.id === modeId ? 'bg-white text-black' : 'text-white/70',
            locked || busy
              ? mode.id === modeId
                ? 'cursor-default'
                : 'cursor-default opacity-50'
              : mode.id === modeId
                ? 'cursor-pointer'
                : 'cursor-pointer hover:bg-white/10 hover:text-white',
          ]"
          :aria-pressed="mode.id === modeId"
          :aria-disabled="locked || busy ? true : undefined"
          @click="selectMode(mode.id)"
        >
          {{ mode.label }}
        </button>
      </div>
    </div>
    <!-- On short phones keep the shutter in reach while the settings scroll. -->
    <div
      class="min-w-0 max-sm:col-span-2 max-sm:mr-4 max-sm:max-h-[max(3.5rem,calc(100dvh-36rem))] max-sm:overflow-y-auto max-sm:overscroll-contain"
    >
      <slot />
    </div>

    <div class="col-start-2 row-start-1 flex items-center gap-2 sm:row-span-2 sm:row-start-1">
      <div class="max-sm:hidden"><slot name="meter" /></div>
      <div class="flex w-22 justify-center">
        <button
          type="button"
          class="flex size-16 items-center justify-center rounded-full border-4 border-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white motion-safe:transition-transform motion-safe:active:scale-95"
          :class="waiting ? 'cursor-default opacity-60' : ''"
          :aria-label="action"
          :aria-disabled="waiting ? true : undefined"
          @keydown="onKeydown"
          @click="trigger"
        >
          <UIcon
            v-if="waiting"
            name="i-lucide-loader-circle"
            class="size-7 text-white motion-safe:animate-spin"
            aria-hidden="true"
          />
          <span
            v-else
            data-shutter
            class="motion-safe:transition-all"
            :class="
              action === 'Stop recording'
                ? 'size-7 rounded-sm bg-red-500'
                : isPhoto
                  ? 'size-12 rounded-full bg-white'
                  : 'size-12 rounded-full bg-red-500'
            "
          />
        </button>
      </div>
    </div>

    <!-- Over the foot of the picture, so nothing below it moves when it comes and goes -->
    <div
      class="pointer-events-none absolute inset-x-0 bottom-full z-30 mb-3 flex flex-col items-center gap-2 *:pointer-events-auto"
    >
      <p
        role="status"
        :class="
          progress && !quiet
            ? 'max-w-md rounded-lg bg-black/80 px-3 py-1.5 text-center text-sm text-white'
            : 'sr-only'
        "
      >
        {{ progress }}
      </p>
      <div role="alert" class="w-full max-w-md empty:hidden">
        <UAlert
          v-if="error"
          icon="i-lucide-triangle-alert"
          color="warning"
          variant="outline"
          class="bg-black/90"
          :title="error"
          close
          @update:open="error = null"
        />
      </div>
    </div>
  </div>
</template>
