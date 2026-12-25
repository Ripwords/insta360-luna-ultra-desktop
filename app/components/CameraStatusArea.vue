<script setup lang="ts">
/**
 * Everything the camera page has to say, in one place, the most urgent first.
 * What costs the user the shot interrupts a screen reader; the rest waits.
 * The preview reports its own trouble on the stage, next to its Retry.
 */
const { alerts } = useCameraTelemetry();
const { error: settingsError } = useCameraSettings();
const { error: trackError } = useTracking();
const { error: focusError } = useTapFocus();

const urgent = computed(() => alerts.value.filter((alert) => alert.urgent));
const others = computed(() => [
  ...new Set(
    [
      settingsError.value,
      trackError.value,
      focusError.value,
      ...alerts.value.filter((alert) => !alert.urgent).map(({ text }) => text),
    ].filter((text) => text !== null),
  ),
]);
</script>

<template>
  <div data-status-area class="flex max-w-md flex-col items-center gap-1.5 text-sm text-white">
    <div role="alert">
      <ul v-if="urgent.length > 0" class="space-y-1 rounded-lg bg-black/85 px-3 py-2 shadow-lg">
        <li v-for="{ text } in urgent" :key="text" class="flex items-start gap-2 font-medium">
          <UIcon
            name="i-lucide-octagon-alert"
            class="mt-0.5 size-4 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <span class="min-w-0">{{ text }}</span>
        </li>
      </ul>
    </div>
    <div role="status">
      <ul v-if="others.length > 0" class="space-y-1 rounded-lg bg-black/75 px-3 py-2">
        <li v-for="text in others" :key="text" class="flex items-start gap-2">
          <UIcon
            name="i-lucide-info"
            class="mt-0.5 size-4 shrink-0 text-white/70"
            aria-hidden="true"
          />
          <span class="min-w-0">{{ text }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>
