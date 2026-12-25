<script setup lang="ts">
// The page's JSON-LD is written out by hand and added with `useHead()`. The
// `nuxt-schema-org` module is off (see `schemaOrg` in `nuxt.config.ts`).
const { data } = defineProps<{
  data: Record<string, unknown>;
}>();

useHead({
  script: [
    {
      type: "application/ld+json",
      innerHTML: JSON.stringify(data),
    },
  ],
});
</script>

<template></template>
