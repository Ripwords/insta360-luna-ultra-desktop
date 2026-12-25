<script setup lang="ts">
const {
  info,
  library,
  host,
  setHost,
  error,
  isConnected,
  isBusy,
  reconnecting,
  available,
  connect,
  disconnect,
} = useCamera();
const { battery, storage } = useCameraTelemetry();
const { reset: resetWatermark } = useWatermarkSettings();

useHead({ title: "Settings" });

/** What is typed, which only becomes the camera's address once it can be one. */
const address = ref(host.value);
const addressProblem = ref<string | null>(null);
watch(host, (saved) => {
  address.value = saved;
});

function saveAddress(): boolean {
  addressProblem.value = setHost(address.value);
  if (addressProblem.value) return false;
  address.value = host.value;
  return true;
}

function connectToAddress() {
  if (saveAddress()) void connect();
}

const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;
</script>

<template>
  <UDashboardPanel id="settings">
    <template #header>
      <UDashboardNavbar title="Settings">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="@container mx-auto w-full max-w-4xl divide-y divide-default pb-12">
        <SettingsSection title="Camera" class="pt-0">
          <template v-if="available && !reconnecting" #caption>
            <p role="status" class="flex items-center gap-2 text-muted">
              <span
                class="size-2 rounded-full"
                :class="isConnected ? 'bg-success' : 'bg-accented'"
              />
              {{ isConnected ? "Connected" : isBusy ? "Connecting…" : "Disconnected" }}
            </p>
          </template>

          <UAlert
            v-if="!available"
            color="neutral"
            variant="subtle"
            title="Desktop app required"
            description="Open Luna Ultra Desktop to connect your camera."
          />

          <CameraReconnecting v-if="reconnecting" class="max-w-none" />
          <template v-else-if="isConnected">
            <div class="flex items-center justify-between gap-3">
              <p class="min-w-0 text-base font-medium text-highlighted">
                {{ info?.deviceName ?? "Luna Ultra" }}
              </p>
              <UButton
                label="Disconnect"
                color="neutral"
                variant="outline"
                size="md"
                class="shrink-0"
                @click="disconnect"
              />
            </div>
            <template v-if="info">
              <dl
                class="flex flex-col justify-between gap-x-5 gap-y-2 rounded-lg bg-muted px-4 py-3 tabular-nums @lg:flex-row @max-lg:[&>div]:flex @max-lg:[&>div]:justify-between @max-lg:[&>div]:gap-3 @max-lg:[&_dd]:text-right"
              >
                <div v-if="battery">
                  <dt class="text-muted">Battery</dt>
                  <dd class="font-medium text-highlighted">
                    <CameraBattery :level="battery.level" :charging="battery.charging" />
                  </dd>
                </div>
                <div v-if="storage">
                  <dt class="text-muted">Storage</dt>
                  <dd class="font-medium text-highlighted">
                    {{ gigabytes(storage.free) }} free{{
                      storage.total ? ` of ${gigabytes(storage.total)}` : ""
                    }}
                  </dd>
                </div>
                <div class="only:flex only:w-full only:justify-between">
                  <dt class="text-muted">Media</dt>
                  <dd class="font-medium text-highlighted">
                    {{ library.length }} {{ library.length === 1 ? "file" : "files" }}
                  </dd>
                </div>
              </dl>
              <details class="-mt-2 -mb-2">
                <summary>Technical details</summary>
                <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 py-2">
                  <dt class="text-muted">Camera address</dt>
                  <dd class="font-mono select-all">{{ info.host }}</dd>
                  <template v-if="info.serial">
                    <dt class="text-muted">Serial</dt>
                    <dd class="font-mono select-all">{{ info.serial }}</dd>
                  </template>
                  <template v-if="info.firmware">
                    <dt class="text-muted">Firmware</dt>
                    <dd class="font-mono select-all">{{ info.firmware }}</dd>
                  </template>
                </dl>
                <p class="pb-2 text-muted">Disconnect first to change the address.</p>
              </details>
            </template>
          </template>

          <UFormField
            v-else
            label="Camera address"
            name="host"
            :error="addressProblem ?? undefined"
            :ui="{ labelWrapper: 'justify-start', container: 'mt-2' }"
          >
            <template #hint>
              <UTooltip
                text="Change this only if the camera uses another address. Clear it to restore the default."
                :content="{ side: 'top' }"
                :ui="{ content: 'max-w-64', text: 'whitespace-normal' }"
              >
                <button
                  type="button"
                  aria-label="Camera address help"
                  class="flex size-6 items-center justify-center rounded-sm text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <UIcon name="i-lucide-circle-help" class="size-4" />
                </button>
              </UTooltip>
            </template>
            <div class="flex flex-wrap items-center gap-3">
              <UInput
                v-model="address"
                name="host"
                placeholder="192.168.42.1"
                :disabled="isBusy || !available"
                autocomplete="off"
                spellcheck="false"
                size="md"
                class="min-w-0 flex-1 basis-44 font-mono"
                @change="saveAddress"
                @keydown.enter="connectToAddress"
              />
              <UButton
                label="Connect camera"
                size="md"
                class="shrink-0"
                :loading="isBusy"
                :disabled="!available"
                @click="connectToAddress"
              />
            </div>
          </UFormField>

          <UAlert
            v-if="error"
            color="error"
            variant="subtle"
            :title="error"
            role="alert"
            :ui="{ description: 'text-default opacity-100' }"
          >
            <template #description>
              <ul class="mt-1 list-disc space-y-1 pl-4">
                <li>Join the camera’s Wi-Fi network.</li>
                <li>
                  Check the camera address. It’s usually
                  <span class="font-mono">192.168.42.1</span>.
                </li>
                <li>
                  In your system settings, allow Luna Ultra Desktop under Privacy &amp; Security ›
                  Local Network.
                </li>
              </ul>
            </template>
          </UAlert>
        </SettingsSection>

        <SettingsSection title="Watermark">
          <WatermarkSettingsForm note="JPEG downloads only. RAW files and videos stay unchanged.">
            <template #reset>
              <UButton
                label="Reset to default"
                size="md"
                color="neutral"
                variant="link"
                class="px-0"
                @click="resetWatermark"
              />
            </template>
          </WatermarkSettingsForm>
        </SettingsSection>

        <SettingsSection title="Appearance">
          <div class="max-w-64">
            <ColorwayToggle />
          </div>
        </SettingsSection>

        <LocalControlPanel />
        <UpdatePanel />
      </div>
    </template>
  </UDashboardPanel>
</template>
