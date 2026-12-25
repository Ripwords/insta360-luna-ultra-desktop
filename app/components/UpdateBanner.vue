<script setup lang="ts">
defineProps<{ collapsed?: boolean }>();

const {
  phase,
  version,
  progress,
  failedStep,
  dismissed,
  problem,
  available,
  check,
  install,
  retry,
  dismiss,
} = useUpdater();

// Check once on startup, then hourly, without nagging when up to date
onMounted(() => {
  if (!available.value) return;
  void check(true);
  const timer = setInterval(() => void check(true), 60 * 60 * 1000);
  onBeforeUnmount(() => clearInterval(timer));
});

/** A failed check is only reported in Settings, where it was asked for. */
const show = computed(() => {
  if (phase.value === "available") return !dismissed.value;
  if (phase.value === "error") return failedStep.value !== "check";
  return phase.value === "downloading" || phase.value === "ready";
});

const downloadText = computed(
  () =>
    `Downloading version ${version.value}${progress.value === null ? "" : `, ${progress.value}%`}`,
);

/** The one button of the collapsed sidebar. Without an action it opens Settings. */
const compact = computed(() => {
  switch (phase.value) {
    case "downloading":
      return { icon: "i-lucide-loader-circle", text: downloadText.value, spin: true };
    case "ready":
      return { icon: "i-lucide-loader-circle", text: "Installing and restarting…", spin: true };
    case "error":
      return {
        icon: "i-lucide-triangle-alert",
        text: `${problem.value?.title} ${problem.value?.help}`,
        color: "error" as const,
      };
    default:
      return {
        icon: "i-lucide-arrow-up-circle",
        text: `Install version ${version.value} and restart`,
        action: install,
      };
  }
});
</script>

<template>
  <div v-if="available && show" class="w-full">
    <div v-if="collapsed" class="flex justify-center">
      <UTooltip :text="compact.text">
        <UButton
          :icon="compact.icon"
          :aria-label="compact.text"
          :color="compact.color ?? 'primary'"
          variant="soft"
          square
          :to="compact.action ? undefined : '/settings'"
          :ui="{ leadingIcon: compact.spin ? 'animate-spin' : '' }"
          @click="compact.action?.()"
        />
      </UTooltip>
    </div>

    <div v-else class="rounded-lg border border-default bg-elevated/60 p-2.5 text-sm">
      <template v-if="phase === 'available'">
        <p class="font-medium text-highlighted">Update available</p>
        <p class="mb-2 text-muted">Version {{ version }}. The app restarts to install it.</p>
        <div class="flex gap-1.5">
          <UButton label="Install" block @click="install" />
          <UButton label="Later" color="neutral" variant="ghost" @click="dismiss" />
        </div>
      </template>

      <template v-else-if="phase === 'downloading'">
        <p class="mb-1.5 font-medium text-highlighted">{{ downloadText }}</p>
        <UProgress :model-value="progress" size="sm" />
      </template>

      <p v-else-if="phase === 'ready'" class="font-medium text-highlighted">
        Installing and restarting…
      </p>

      <template v-else-if="problem">
        <p class="font-medium text-error">{{ problem.title }}</p>
        <p class="mb-2 text-muted">{{ problem.help }}</p>
        <UButton label="Try again" color="neutral" variant="outline" @click="retry" />
      </template>
    </div>
  </div>
</template>
