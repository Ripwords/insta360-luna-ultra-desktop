<script setup lang="ts">
const { level, charging = false } = defineProps<{
  /** Percent. */
  level: number;
  charging?: boolean;
}>();

const color = computed(() => batteryColor(level));
const fill = computed(() => Math.min(1, Math.max(0, level / 100)));
</script>

<template>
  <UTooltip text="Plugged in" :disabled="!charging">
    <span
      class="inline-flex items-center gap-1 text-sm whitespace-nowrap text-(--battery-light) tabular-nums transition-colors duration-700 motion-reduce:transition-none dark:text-(--battery-dark)"
      :style="{ '--battery-light': color.light, '--battery-dark': color.dark }"
    >
      <UIcon v-if="charging" name="i-lucide-zap" class="size-4 shrink-0" />
      <svg viewBox="0 0 24 14" fill="none" class="h-3.5 w-6 shrink-0" aria-hidden="true">
        <rect x="1" y="1" width="19" height="12" rx="3" stroke="currentColor" stroke-width="1.5" />
        <path d="M22.5 5.5v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <rect
          x="3.25"
          y="3.25"
          width="14.5"
          height="7.5"
          rx="1"
          fill="currentColor"
          class="origin-left transition-transform duration-700 [transform-box:fill-box] motion-reduce:transition-none"
          :style="{ transform: `scaleX(${fill})` }"
        />
      </svg>
      <span>{{ level }}%<span v-if="charging" class="sr-only">, plugged in</span></span>
    </span>
  </UTooltip>
</template>
