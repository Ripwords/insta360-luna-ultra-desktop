<script setup lang="ts">
const { enabled, phase, turnOn, turnOff } = useWebcam();

const stopping = computed(() => phase.value === "stopping");

function toggle() {
  if (stopping.value) return;
  void (enabled.value ? turnOff() : turnOn());
}
</script>

<template>
  <UTooltip text="Webcam mode">
    <UButton
      icon="i-lucide-webcam"
      color="neutral"
      :variant="enabled ? 'solid' : 'ghost'"
      aria-label="Webcam mode"
      :aria-pressed="enabled"
      :aria-disabled="stopping"
      @click="toggle"
    />
  </UTooltip>
</template>
