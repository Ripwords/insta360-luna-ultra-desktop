<script setup lang="ts">
/**
 * Stands in for the connect prompt while a session the user already set up is
 * coming back. Pairing instructions would be wrong here: nothing needs doing.
 */
const { disconnect } = useCamera();
</script>

<template>
  <div class="flex max-w-md flex-wrap items-center gap-3">
    <div class="flex min-w-0 flex-1 basis-60 items-start gap-3" role="status">
      <UIcon
        name="i-lucide-loader-circle"
        class="mt-0.5 size-5 shrink-0 text-muted motion-safe:animate-spin"
      />
      <div class="min-w-0 text-left">
        <p class="font-medium text-highlighted">Reconnecting to the camera</p>
        <p class="text-sm text-muted">
          The connection dropped. Keep the camera on and nearby, and stay on its Wi-Fi.
        </p>
      </div>
    </div>
    <UButton label="Cancel" color="neutral" variant="outline" size="md" @click="disconnect" />
  </div>
</template>
