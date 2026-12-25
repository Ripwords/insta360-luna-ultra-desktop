<script setup lang="ts">
import { formatRemaining } from "~/utils/cameraLabels";
import { FEATURES } from "~/utils/features";

const { isConnected, disconnect } = useCamera();
useCameraSearch();

/**
 * Outlives the connection by the length of the transition: unmounting it at
 * the start would take the 3D Luna away before it could move.
 */
const connectMounted = ref(!isConnected.value);
watch(isConnected, (connected) => {
  if (!connected) connectMounted.value = true;
});
const { settings, loading, reload } = useCameraSettings();
const {
  active,
  starting,
  stalled,
  hasFrame,
  error: liveError,
  diagnostics,
  start,
  stop,
  retry,
} = useLiveView();
const { recording, elapsedLabel } = useCameraCapture();
const { battery, storage } = useCameraTelemetry();
const { enabled: webcamOn } = useWebcam();
const { ready: gimbalReady } = useGimbal();
// Scrolling over the picture is the desktop way to zoom; the dial is a readout
// you can also drag. Both drive the same gesture state.
const { onWheel } = useCameraZoom();

useHead({ title: "Camera" });

/** The deep settings live in a slide-over, so the viewfinder never scrolls. */
const settingsOpen = ref(false);

/**
 * Opening the page should feel like picking up a camera: the preview starts on
 * its own as soon as we are connected, and stops when the connection drops.
 * Webcam mode pauses it: OBS shows the picture, and decoding it twice is
 * wasted work. Stopping releases only the viewfinder's claim.
 */
watch(
  [isConnected, webcamOn],
  ([connected, webcam]) => {
    if (connected && !webcam) void start();
    else void stop();
  },
  { immediate: true },
);

/**
 * The preview holds the camera's single HTTP connection. Release it *before*
 * navigating away and wait for it to close — otherwise the next page (e.g. the
 * gallery, which reads media over that same connection) races the tear-down,
 * its requests fail, and the health detector force-disconnects the camera.
 */
onBeforeRouteLeave(async () => {
  // Releases only the viewfinder's claim; webcam mode keeps streaming.
  await stop();
});

/** On its way: asked for, or accepted without a picture so far. */
const waiting = computed(
  () => starting.value || (active.value && !hasFrame.value && !stalled.value),
);

/** The camera reports remaining recording time in seconds. */
const remaining = computed(() => {
  const seconds = settings.value.remaining_time;
  if (typeof seconds !== "number") return null;
  return seconds > 0 ? formatRemaining(seconds) : "0 min";
});

const learned = useFocusLearned();
const hint = computed(
  () => hasFrame.value && gimbalReady.value && !recording.value && !learned.value,
);
</script>

<template>
  <UDashboardPanel id="camera" :ui="{ body: 'p-0 sm:p-0 gap-0 sm:gap-0' }">
    <template #header>
      <UDashboardNavbar title="Camera">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <WebcamSwitch v-if="isConnected" />
          <UTooltip v-if="isConnected" text="Disconnect">
            <UButton
              icon="i-lucide-unplug"
              color="neutral"
              variant="ghost"
              aria-label="Disconnect camera"
              @click="disconnect"
            />
          </UTooltip>
          <UTooltip
            v-if="isConnected"
            text="Read the settings, timelapse interval and lens from the camera again"
          >
            <UButton
              icon="i-lucide-refresh-cw"
              color="neutral"
              variant="ghost"
              :loading
              class="max-sm:hidden"
              aria-label="Reload settings"
              @click="reload"
            />
          </UTooltip>
          <UButton
            v-if="FEATURES.allSettings"
            icon="i-lucide-sliders-horizontal"
            color="neutral"
            variant="ghost"
            :disabled="!isConnected"
            aria-label="Camera settings"
            @click="settingsOpen = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <Transition name="connect" :duration="1000" @after-leave="connectMounted = !isConnected">
          <CameraConnect v-if="connectMounted" v-show="!isConnected" class="absolute inset-0" />
        </Transition>
        <Transition name="viewfinder" :duration="{ enter: 1300, leave: 700 }">
          <div v-if="isConnected" class="absolute inset-0 z-10 flex flex-col overflow-y-auto">
            <WebcamPanel />

            <!--
          The back of a camera: the picture, with every control beside or under
          it and none on it. It is black in both themes, as the picture needs.
        -->
            <div
              class="dark grid min-h-0 scheme-dark flex-1 select-none grid-cols-[3.5rem_minmax(0,1fr)_5.5rem] grid-rows-[auto_minmax(15rem,1fr)_auto] bg-black text-white"
            >
              <div
                data-readouts
                data-enter="top"
                class="col-start-2 flex h-9 items-center justify-between gap-4 whitespace-nowrap text-sm tabular-nums text-white/60"
              >
                <div class="flex flex-1 items-center gap-4">
                  <span v-if="remaining">{{ remaining }} left</span>
                  <span v-if="storage">{{ (storage.free / 1e9).toFixed(1) }} GB</span>
                </div>
                <!-- Red here and on the shutter means recording. Only a low battery is red too. -->
                <span
                  v-if="recording"
                  role="timer"
                  class="flex items-center gap-2 text-base font-medium text-white"
                >
                  <span class="size-2.5 rounded-full bg-red-500 motion-safe:animate-pulse" />
                  {{ elapsedLabel }}
                </span>
                <span v-else-if="hint" class="truncate">
                  Drag to steer. Double-click to track. Right-click or right-drag to focus.
                </span>
                <div class="flex flex-1 justify-end">
                  <CameraBattery
                    v-if="battery"
                    :level="battery.level"
                    :charging="battery.charging"
                  />
                </div>
              </div>

              <div
                data-enter="left"
                class="relative z-20 col-start-1 row-start-2 flex items-center justify-center"
              >
                <CameraGimbalRail />
              </div>

              <div
                class="relative col-start-2 row-start-2 min-w-0 [container-type:size]"
                @wheel="onWheel"
              >
                <!-- Where the picture will be, until there is one -->
                <div
                  v-if="!hasFrame"
                  class="absolute inset-0 m-auto aspect-video w-[min(100cqw,177.78cqh)] bg-neutral-900"
                />
                <LiveView class="absolute inset-0" />
                <CameraGuides />
                <CameraGimbalStick />
                <CameraTrackOverlay />

                <!-- No picture: why, and the one thing to do about it -->
                <div
                  v-if="!hasFrame"
                  class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-20 text-center text-sm text-white/80 *:pointer-events-auto"
                  :class="stalled ? 'bg-black/70' : ''"
                >
                  <template v-if="webcamOn && !active">
                    <UIcon name="i-lucide-cast" class="size-6" />
                    <p class="max-w-xs">
                      Webcam mode is on, so the preview is paused. OBS can show the picture.
                    </p>
                  </template>
                  <template v-else-if="waiting">
                    <UIcon name="i-lucide-loader-circle" class="size-6 motion-safe:animate-spin" />
                    <p role="status">Starting preview…</p>
                    <UButton
                      color="neutral"
                      variant="subtle"
                      size="md"
                      label="Cancel"
                      @click="() => stop()"
                    />
                  </template>
                  <template v-else>
                    <p v-if="liveError" role="status" class="max-w-sm text-white">
                      {{ liveError }}
                    </p>
                    <UButton
                      :icon="liveError ? 'i-lucide-rotate-cw' : 'i-lucide-play'"
                      color="neutral"
                      variant="subtle"
                      size="md"
                      :label="liveError ? 'Retry' : 'Start preview'"
                      @click="() => (liveError ? retry() : start())"
                    />
                  </template>
                </div>

                <div
                  class="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4"
                >
                  <CameraStatusArea />
                </div>
              </div>

              <div
                data-enter="right"
                class="relative z-20 col-start-3 row-start-2 flex min-h-0 flex-col items-center justify-center gap-5 py-3"
                @wheel="onWheel"
              >
                <CameraZoomDial class="max-h-80" />
                <div class="flex flex-col items-center gap-1">
                  <CameraGuideMenu />
                  <CameraLensMenu />
                </div>
              </div>

              <CameraCaptureBar
                data-enter="bottom"
                class="col-span-2 col-start-2 row-start-3 pb-4 pt-3"
              >
                <CameraProBar />
                <template #meter><CameraHistogram /></template>
              </CameraCaptureBar>
            </div>
          </div>
        </Transition>
      </div>

      <!-- Portals to the document body, so it lives here without disturbing the panel slots -->
      <USlideover
        v-model:open="settingsOpen"
        title="Camera settings"
        description="Everything the camera exposes."
      >
        <template #body>
          <CameraSettings />

          <details v-if="diagnostics.length > 0" class="mt-8 text-sm">
            <summary class="cursor-pointer text-muted">Live view diagnostics</summary>
            <pre class="mt-2 overflow-x-auto rounded bg-elevated p-3 text-sm">{{
              diagnostics.join("\n")
            }}</pre>
          </details>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>

<style scoped>
/*
 * Connecting steps into the lens: the Luna comes closer while an iris opens
 * from it onto the viewfinder, then the controls slide in from their edges.
 * Disconnecting closes the iris back onto the camera.
 */
.viewfinder-enter-active,
.viewfinder-leave-active {
  --iris: 50% 20%;
  overflow: hidden;
  pointer-events: none;
  will-change: clip-path;
}
@media (min-width: 48rem) {
  .viewfinder-enter-active,
  .viewfinder-leave-active {
    --iris: 75% 50%;
  }
}
.viewfinder-enter-active {
  transition: clip-path 900ms cubic-bezier(0.7, 0, 0.2, 1) 150ms;
}
.viewfinder-leave-active {
  transition: clip-path 650ms cubic-bezier(0.7, 0, 0.2, 1);
}
.viewfinder-enter-from,
.viewfinder-leave-to {
  clip-path: circle(0% at var(--iris));
}
.viewfinder-enter-to,
.viewfinder-leave-from {
  clip-path: circle(150% at var(--iris));
}

.viewfinder-enter-active [data-enter] {
  transition:
    transform 550ms cubic-bezier(0.2, 0.8, 0.2, 1) 700ms,
    opacity 400ms ease-out 700ms;
}
.viewfinder-enter-from [data-enter] {
  opacity: 0;
}
.viewfinder-enter-from [data-enter="top"] {
  transform: translateY(-1rem);
}
.viewfinder-enter-from [data-enter="left"] {
  transform: translateX(-2rem);
}
.viewfinder-enter-from [data-enter="right"] {
  transform: translateX(2rem);
}
.viewfinder-enter-from [data-enter="bottom"] {
  transform: translateY(2rem);
}

.connect-enter-active :deep([data-connect-model]),
.connect-leave-active :deep([data-connect-model]) {
  transition: transform 1000ms cubic-bezier(0.7, 0, 0.2, 1);
}
.connect-enter-from :deep([data-connect-model]),
.connect-leave-to :deep([data-connect-model]) {
  transform: scale(1.8);
}
.connect-enter-active :deep([data-connect-text]) {
  transition: opacity 400ms ease-out 450ms;
}
.connect-leave-active :deep([data-connect-text]) {
  transition: opacity 250ms ease-in 250ms;
}
.connect-enter-from :deep([data-connect-text]),
.connect-leave-to :deep([data-connect-text]) {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .viewfinder-enter-active,
  .viewfinder-leave-active {
    clip-path: none;
    transition: opacity 200ms linear;
  }
  .viewfinder-enter-from,
  .viewfinder-leave-to {
    opacity: 0;
  }
  .viewfinder-enter-active [data-enter],
  .connect-enter-active :deep([data-connect-model]),
  .connect-leave-active :deep([data-connect-model]) {
    transform: none;
    transition: none;
  }
}
</style>
