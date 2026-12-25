<script setup lang="ts">
import { useClipboard } from "@vueuse/core";

/** How webcam mode is going, while there is anything to say. WebcamSwitch turns it on. */
const { enabled, status, phase, error, refused, turnOff } = useWebcam();
const { copy, copied } = useClipboard({ copiedDuring: 1500 });

const setupOpen = ref(false);

const url = computed(() => (enabled.value ? (status.value?.url ?? "") : ""));

interface Line {
  text: string;
  icon: string;
  tone: string;
  spin?: boolean;
}

const line = computed<Line | null>(() => {
  const current = status.value;
  switch (phase.value) {
    case "serving": {
      const size = current?.width && current.height ? ` · ${current.width}×${current.height}` : "";
      return current?.clients
        ? { text: `The picture is being received${size}`, icon: "i-lucide-radio", tone: "success" }
        : { text: `Ready for OBS to connect${size}`, icon: "i-lucide-radio", tone: "neutral" };
    }
    case "stalled":
      return {
        text: "The camera stopped sending video. Its screen may have gone to sleep. Tap the camera's screen to wake it.",
        icon: "i-lucide-triangle-alert",
        tone: "warning",
      };
    case "disconnected":
      return { text: "Camera disconnected", icon: "i-lucide-wifi-off", tone: "neutral" };
    case "requested":
      return {
        text: "Waiting for the camera",
        icon: "i-lucide-loader-circle",
        tone: "neutral",
        spin: true,
      };
    case "stopping":
      return {
        text: "Stopping",
        icon: "i-lucide-loader-circle",
        tone: "neutral",
        spin: true,
      };
    case "uncertain":
      return {
        text: "The app could not confirm that webcam mode stopped. Downloads wait until it has.",
        icon: "i-lucide-triangle-alert",
        tone: "warning",
      };
    default:
      return null;
  }
});

/** The colour is on the icon alone: as text these fall short on a light panel. */
const TONES: Record<string, string> = {
  success: "text-success",
  warning: "text-warning",
  neutral: "text-muted",
};
</script>

<template>
  <section
    v-if="enabled || line || error || refused"
    class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-default px-4 py-2 sm:px-6"
    aria-label="Webcam mode"
  >
    <p v-if="error" class="flex items-start gap-2 text-sm text-default" role="alert">
      <UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-4 shrink-0 text-error" />
      <span class="min-w-0">{{ error }}</span>
    </p>

    <div v-if="refused" class="flex flex-wrap items-center gap-x-3 gap-y-2" role="status">
      <p class="min-w-0 text-sm text-default">
        You can turn on webcam mode once your downloads are done.
      </p>
      <UButton label="See downloads" color="neutral" variant="outline" size="md" to="/downloads" />
    </div>

    <div v-if="line" class="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
      <p class="flex min-w-0 items-start gap-2 text-sm text-default" role="status">
        <UIcon
          :name="line.icon"
          class="mt-0.5 size-4 shrink-0"
          :class="[TONES[line.tone], line.spin && 'motion-safe:animate-spin']"
        />
        <span class="min-w-0">{{ line.text }}</span>
      </p>
      <UButton
        v-if="phase === 'uncertain'"
        label="Try again"
        color="neutral"
        variant="outline"
        size="md"
        @click="turnOff"
      />
      <UFieldGroup v-if="url" class="min-w-64 flex-1">
        <UInput
          :model-value="url"
          readonly
          size="md"
          aria-label="Stream address"
          class="min-w-0 flex-1"
          :ui="{ base: 'font-mono' }"
        />
        <UButton
          :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
          :label="copied ? 'Copied' : 'Copy'"
          color="neutral"
          variant="outline"
          size="md"
          @click="copy(url)"
        />
      </UFieldGroup>
    </div>

    <UButton
      v-if="enabled"
      label="Set up OBS"
      icon="i-lucide-circle-help"
      color="neutral"
      variant="outline"
      size="md"
      @click="setupOpen = true"
    />

    <!-- In the app, not a link: the desktop webview has no way to open an external page. -->
    <UModal
      v-model:open="setupOpen"
      title="Set up OBS"
      description="Show the camera's picture in OBS, and from there in your calls."
    >
      <template #body>
        <ol class="list-decimal space-y-2 pl-5 text-sm text-default">
          <li>
            In OBS, under <strong class="font-medium text-highlighted">Sources</strong>, select +
            and choose <strong class="font-medium text-highlighted">Browser</strong>.
          </li>
          <li>
            Copy the stream address from this page and paste it into
            <strong class="font-medium text-highlighted">URL</strong>.
          </li>
          <li>
            Set <strong class="font-medium text-highlighted">Width</strong> and
            <strong class="font-medium text-highlighted">Height</strong> to your canvas size, such
            as 1920 and 1080. Then select OK.
          </li>
          <li>
            Select <strong class="font-medium text-highlighted">Start Virtual Camera</strong>, and
            pick <strong class="font-medium text-highlighted">OBS Virtual Camera</strong> in Zoom,
            Meet, Teams or Discord.
          </li>
        </ol>
      </template>
    </UModal>
  </section>
</template>
