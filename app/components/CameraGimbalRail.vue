<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { useTimeoutFn } from "@vueuse/core";
import type { ProtoObject } from "~/utils/lunaProto";
import { choiceNote, type RailChoice } from "~/utils/railChoices";

/**
 * The tools for aiming, in the column left of the picture: first the ones that
 * move the gimbal, then the ones that act on what is in the picture. Steering
 * and focusing by hand happen on the picture itself (CameraGimbalStick).
 */
const { ready, error, acting, modeLock, recenter, flip } = useGimbal();
const head = useHeadTracking();
onMounted(() => void head.refreshSupport());

function onRecenter() {
  if (head.on.value) void head.recenter();
  else void recenter();
}

const { settings, isSaving, verdict, update, setGimbalOption, setMetering } = useCameraSettings();
const { active, selecting, framing, starting, auto, sample, trackAuto, stop } = useTracking();
const { active: previewing, hasFrame } = useLiveView();

const tracking = computed(() => active.value || starting.value || auto.value || selecting.value);

const trackItems = computed<DropdownMenuItem[]>(() => [
  {
    label: "Draw a box around it",
    icon: "i-lucide-square-dashed-mouse-pointer",
    disabled: !hasFrame.value,
    onSelect: () => (selecting.value = true),
  },
  {
    label: "Let the camera pick",
    icon: "i-lucide-scan-face",
    onSelect: () => void trackAuto(),
  },
]);

function endTracking() {
  if (selecting.value) selecting.value = false;
  else void stop();
}

const gimbal = computed(() => settings.value.gimbal_options as ProtoObject | undefined);
const asText = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : undefined;

const gimbalChoices = computed<RailChoice[]>(() => [
  {
    field: "gimbal_options",
    title: "Gimbal mode",
    options: [
      { value: "2", label: "Follow" },
      { value: "3", label: "Pitch lock" },
      { value: "1", label: "FPV" },
      { value: "4", label: "FPV-V" },
      { value: "5", label: "Lock" },
    ],
    current: asText(gimbal.value?.gimbal_mode),
    choose: (value) => setGimbalOption({ gimbal_mode: Number(value) }),
    locked: modeLock.value,
  },
  {
    field: "gimbal_options",
    title: "Follow speed",
    options: [
      { value: "1", label: "Slow" },
      { value: "2", label: "Medium" },
      { value: "3", label: "Fast" },
    ],
    current: asText(gimbal.value?.gimbal_follow_speed),
    choose: (value) => setGimbalOption({ gimbal_follow_speed: Number(value) }),
  },
]);

const focusChoices = computed<RailChoice[]>(() => [
  {
    field: "af_mode",
    title: "Focus",
    options: [
      { value: "AF_CONTINUOUS", label: "Continuous" },
      { value: "AF_SINGLE", label: "Single" },
      { value: "AF_PRODUCT_SHOWCASE", label: "Product showcase" },
    ],
    current: asText(settings.value.af_mode),
    choose: (value) => update("AF_MODE", "af_mode", value),
  },
  {
    field: "metering_mode",
    title: "Exposure metering",
    options: [
      { value: "METERING_MATRIX", label: "The whole picture" },
      { value: "METERING_FACE_PRIORITY", label: "Faces" },
    ],
    current: asText(settings.value.metering_mode),
    choose: setMetering,
  },
]);

/** The menu closes on a choice, so how it went is told next to the rail. */
const OUTCOME_SHOWN_MS = 8000;
const lastChosen = ref<string | null>(null);
const chosen = computed(() =>
  [...gimbalChoices.value, ...focusChoices.value].find(({ title }) => title === lastChosen.value),
);
const outcome = computed(
  () =>
    chosen.value &&
    choiceNote(chosen.value, isSaving(chosen.value.field), verdict(chosen.value.field)),
);
const { start: forgetSoon, stop: keepOutcome } = useTimeoutFn(
  () => (lastChosen.value = null),
  OUTCOME_SHOWN_MS,
  { immediate: false },
);
watch([lastChosen, () => outcome.value?.warn], ([, warn]) => {
  if (warn) forgetSoon();
  else keepOutcome();
});

// The grid that had the focus is gone, so it goes back to the button it came
// from, unless something else has taken it since.
const rail = useTemplateRef("rail");
watch(framing, (now) => {
  if (now) return;
  setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    rail.value?.querySelector<HTMLElement>("[data-framing-trigger]")?.focus();
  });
});

const note = computed(() => {
  if (head.error.value) return { text: head.error.value, warn: true };
  if (error.value) return { text: error.value, warn: true };
  if (outcome.value) return outcome.value;
  if (head.state.value === "starting") return { text: "Starting head tracking…", warn: false };
  if (head.state.value === "waiting")
    return {
      text: "Waiting for your AirPods. Wear both, and pick a microphone other than the AirPods.",
      warn: false,
    };
  if (selecting.value) return { text: "Drag a box around the subject. Esc cancels.", warn: false };
  if (sample.value.state === "lost") return { text: "Subject lost, looking for it…", warn: true };
  if (starting.value) return { text: "Looking for a subject…", warn: false };
  if (auto.value && !active.value) return { text: "Waiting for a subject", warn: false };
  return null;
});
</script>

<template>
  <div v-if="ready" class="relative flex flex-col items-center">
    <div ref="rail" class="flex flex-col items-center gap-1">
      <UTooltip
        :text="head.on.value ? 'Recenter on where you are looking' : 'Recenter'"
        :content="{ side: 'right' }"
      >
        <UButton
          icon="i-lucide-crosshair"
          color="neutral"
          size="lg"
          variant="ghost"
          class="text-white/70 hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15"
          :aria-label="
            head.on.value ? 'Recenter the gimbal on where you are looking' : 'Recenter the gimbal'
          "
          :aria-disabled="acting"
          @click="onRecenter"
        />
      </UTooltip>
      <UTooltip text="Flip front / selfie" :content="{ side: 'right' }">
        <UButton
          icon="i-lucide-switch-camera"
          color="neutral"
          size="lg"
          variant="ghost"
          class="text-white/70 hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15"
          aria-label="Flip between front and selfie"
          :aria-disabled="acting"
          @click="flip"
        />
      </UTooltip>
      <CameraRailMenu
        label="Gimbal mode and speed"
        icon="i-lucide-rotate-3d"
        :choices="gimbalChoices"
        @chosen="lastChosen = $event.title"
      />
      <CameraMovePanel />
      <UTooltip
        v-if="head.supported.value"
        :text="head.on.value ? 'Stop following your AirPods' : 'Follow your head with AirPods'"
        :content="{ side: 'right' }"
      >
        <UButton
          icon="i-lucide-headphones"
          color="neutral"
          size="lg"
          :variant="head.on.value ? 'solid' : 'ghost'"
          :class="
            head.on.value
              ? ''
              : 'text-white/70 hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15'
          "
          :aria-label="
            head.on.value ? 'Stop following your AirPods' : 'Follow your head with AirPods'
          "
          :aria-pressed="head.on.value"
          @click="head.toggle"
        />
      </UTooltip>
      <div class="mt-4">
        <CameraRailMenu
          label="Focus and metering"
          icon="i-lucide-focus"
          :choices="focusChoices"
          @chosen="lastChosen = $event.title"
        />
      </div>
      <div>
        <UTooltip v-if="tracking" text="Stop tracking" :content="{ side: 'right' }">
          <UButton
            icon="i-lucide-user-x"
            color="neutral"
            size="lg"
            variant="solid"
            aria-label="Stop tracking"
            @click="endTracking"
          />
        </UTooltip>
        <CameraRailMenu
          v-else
          label="Track a subject"
          icon="i-lucide-user-search"
          :items="trackItems"
        />
      </div>
      <div v-if="active && previewing">
        <UTooltip text="Choose where to keep the subject" :content="{ side: 'right' }">
          <UButton
            data-framing-trigger
            icon="i-lucide-grid-3x3"
            color="neutral"
            size="lg"
            :variant="framing ? 'solid' : 'ghost'"
            :class="
              framing
                ? ''
                : 'text-white/70 hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15'
            "
            aria-label="Choose where to keep the subject"
            :aria-pressed="framing"
            @click="framing = !framing"
          />
        </UTooltip>
      </div>
    </div>

    <div
      role="status"
      class="pointer-events-none absolute left-full top-1/2 z-20 ml-4 w-max -translate-y-1/2"
    >
      <p
        v-if="note"
        class="flex max-w-64 items-start gap-1.5 rounded-lg bg-black/80 px-2.5 py-1.5 text-sm text-white"
      >
        <UIcon
          v-if="note.warn"
          name="i-lucide-triangle-alert"
          class="mt-0.5 size-4 shrink-0 text-amber-400"
        />
        <span class="min-w-0">{{ note.text }}</span>
      </p>
    </div>
  </div>
</template>
