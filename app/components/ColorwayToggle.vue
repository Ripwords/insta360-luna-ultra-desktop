<script setup lang="ts">
defineProps<{ collapsed?: boolean }>();

const colorMode = useColorMode();

const isDark = computed({
  get: () => colorMode.value === "dark",
  set: (value) => {
    colorMode.preference = value ? "dark" : "light";
  },
});
</script>

<template>
  <UColorModeButton v-if="collapsed" color="neutral" variant="ghost" />
  <UFieldGroup v-else class="w-full">
    <UButton
      label="Arctic"
      :aria-pressed="!isDark"
      size="md"
      block
      class="min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :color="isDark ? 'neutral' : 'primary'"
      :variant="isDark ? 'outline' : 'solid'"
      @click="isDark = false"
    />
    <UButton
      label="Midnight"
      :aria-pressed="isDark"
      size="md"
      block
      class="min-w-0 flex-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :color="isDark ? 'primary' : 'neutral'"
      :variant="isDark ? 'solid' : 'outline'"
      @click="isDark = true"
    />
  </UFieldGroup>
</template>
