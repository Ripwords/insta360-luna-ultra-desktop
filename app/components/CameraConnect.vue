<script setup lang="ts">
/** The camera page without a camera: what the app is doing, and the Luna itself. */
const { error, isConnected, isBusy, reconnecting, available, searching, connect } = useCamera();

const heading = computed(() => {
  if (isConnected.value) return "Connected";
  if (!available.value) return "Connect your Luna Ultra";
  return searching.value ? "Looking for your Luna Ultra" : "Luna Ultra disconnected";
});

const celebrate = ref(0);
watch(isConnected, (connected) => {
  if (connected) celebrate.value += 1;
});
</script>

<template>
  <div
    class="grid grid-rows-[minmax(0,2fr)_minmax(0,3fr)] overflow-hidden bg-default md:grid-cols-2 md:grid-rows-1"
  >
    <div data-connect-model class="min-h-0 md:order-2">
      <LunaModel class="size-full" :celebrate />
    </div>

    <div
      data-connect-text
      class="flex min-w-0 flex-col justify-start gap-6 overflow-y-auto p-6 md:justify-center lg:pl-12"
    >
      <CameraReconnecting v-if="reconnecting" />

      <template v-else>
        <div class="space-y-3" role="status">
          <h1 class="text-3xl font-semibold tracking-tight text-highlighted lg:text-4xl">
            {{ heading }}
          </h1>
          <p v-if="searching" class="flex max-w-md items-start gap-3 text-muted">
            <UIcon
              name="i-lucide-loader-circle"
              class="mt-1 size-4 shrink-0 motion-safe:animate-spin"
            />
            Turn the camera on and join its Wi-Fi network. It connects by itself.
          </p>
        </div>

        <UAlert
          v-if="!available"
          class="max-w-md"
          icon="i-lucide-monitor-down"
          color="warning"
          variant="subtle"
          title="Desktop app required"
          description="Connecting to the camera needs the packaged Luna Ultra desktop app."
        />

        <!-- Not an alarm while searching: it is what a camera still off looks like -->
        <UAlert
          v-if="error && !isConnected"
          class="max-w-md"
          icon="i-lucide-info"
          :color="searching ? 'neutral' : 'error'"
          variant="subtle"
          :title="error"
        >
          <template #actions>
            <UButton
              label="Open settings"
              size="md"
              color="neutral"
              variant="outline"
              to="/settings"
            />
          </template>
        </UAlert>

        <UButton
          v-if="available && !searching && !isConnected"
          class="self-start"
          size="xl"
          icon="i-lucide-cable"
          :label="isBusy ? 'Connecting' : 'Connect camera'"
          :loading="isBusy"
          @click="connect"
        />
      </template>
    </div>
  </div>
</template>
