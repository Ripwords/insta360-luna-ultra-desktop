<script setup lang="ts">
const { phase, version, progress, errorMessage, problem, available, check, install, retry } =
  useUpdater();

const installed = ref<string | null>(null);
onMounted(async () => {
  if (!available.value) return;
  const { getVersion } = await import("@tauri-apps/api/app");
  installed.value = await getVersion().catch(() => null);
});

const status = computed(() => {
  switch (phase.value) {
    case "checking":
      return "Checking for updates…";
    case "uptodate":
      return "You’re up to date.";
    case "available":
      return `Version ${version.value} is available. The app restarts to install it.`;
    case "downloading":
      return `Downloading version ${version.value}…`;
    case "ready":
      return "Installing and restarting…";
    case "error":
      return problem.value?.title;
    default:
      return "Checks at startup and every hour.";
  }
});
</script>

<template>
  <SettingsSection v-if="available" title="Updates">
    <template v-if="installed" #caption>
      <p class="text-muted tabular-nums">Version {{ installed }}</p>
    </template>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0 flex-1 basis-40 space-y-1">
        <p role="status" :class="problem ? 'text-error' : 'text-default'">{{ status }}</p>
        <p v-if="problem" class="text-muted">{{ problem.help }}</p>
      </div>
      <span v-if="phase === 'downloading'" class="shrink-0 tabular-nums text-muted">
        {{ progress === null ? "" : `${progress}%` }}
      </span>
      <UButton
        v-else-if="phase === 'available'"
        size="md"
        label="Install"
        class="shrink-0"
        @click="install"
      />
      <UButton
        v-else-if="phase === 'error'"
        size="md"
        label="Try again"
        color="neutral"
        variant="outline"
        class="shrink-0"
        @click="retry"
      />
      <UButton
        v-else-if="phase !== 'ready'"
        size="md"
        label="Check for updates"
        color="neutral"
        variant="outline"
        class="shrink-0"
        :loading="phase === 'checking'"
        @click="check()"
      />
    </div>

    <UProgress
      v-if="phase === 'downloading'"
      :model-value="progress"
      size="md"
      aria-label="Update download"
    />

    <details v-if="problem && errorMessage" class="text-muted">
      <summary>Technical details</summary>
      <p class="mt-1 wrap-anywhere select-text">{{ errorMessage }}</p>
    </details>
  </SettingsSection>
</template>
