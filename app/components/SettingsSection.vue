<script setup lang="ts">
defineProps<{ title: string; labelFor?: string }>();
</script>

<template>
  <section
    :aria-label="title"
    class="grid min-w-0 grid-cols-1 gap-x-6 gap-y-3 py-5 text-sm @2xl:grid-cols-[21%_minmax(0,1fr)]"
  >
    <header class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 @2xl:block">
      <h2 class="text-lg leading-8 font-semibold tracking-tight text-highlighted">
        <label v-if="labelFor" :for="labelFor">{{ title }}</label>
        <template v-else>{{ title }}</template>
      </h2>
      <slot name="caption" />
    </header>
    <div class="min-w-0 space-y-4 wrap-anywhere">
      <slot />
    </div>
  </section>
</template>

<style scoped>
@reference "../assets/css/main.css";

:deep(summary) {
  @apply flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-sm py-2 font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary;
}

:deep(summary::-webkit-details-marker) {
  display: none;
}

:deep(summary::after) {
  content: "";
  @apply mr-2 mb-1 size-2 shrink-0 rotate-45 border-r-2 border-b-2 border-current;
}

:deep(details[open] > summary::after) {
  @apply mt-1 mb-0 rotate-225;
}
</style>
