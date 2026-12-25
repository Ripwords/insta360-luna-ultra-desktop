<script setup lang="ts">
/**
 * One reading in the settings bar: what it is, and what it is on, which can take
 * several values ("4K 30 fps 16:9"). Without anything to choose it is only text.
 * A locked one still opens, so the reason it cannot change can be read.
 */
const {
  label,
  values,
  editable = true,
  open = false,
  mark = null,
  locked = null,
} = defineProps<{
  label: string;
  values: string[];
  editable?: boolean;
  open?: boolean;
  locked?: string | null;
  mark?: { icon: string; color: string; text: string } | null;
}>();

const icon = computed(() => {
  if (locked) return { name: "i-lucide-lock-keyhole", color: "" };
  if (mark) return { name: mark.icon, color: mark.color };
  return editable ? { name: "i-lucide-chevron-up", color: "" } : null;
});
</script>

<template>
  <component
    :is="editable ? 'button' : 'div'"
    :type="editable ? 'button' : undefined"
    data-chip
    class="rounded-md px-2.5 py-1 text-left whitespace-nowrap"
    :class="[
      editable
        ? 'cursor-pointer transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-300'
        : '',
      open ? 'bg-white/15' : '',
    ]"
  >
    <span class="flex items-center gap-1 text-sm leading-5 text-white/60">
      <span data-label>{{ label }}</span>
      <!-- One place for every sign, so none of them moves anything -->
      <span class="flex size-3.5 shrink-0" :title="locked ?? mark?.text">
        <UIcon
          v-if="icon"
          :name="icon.name"
          :class="icon.color"
          class="size-3.5"
          aria-hidden="true"
        />
      </span>
      <span v-if="locked" class="sr-only">Locked. {{ locked }}</span>
      <span v-if="mark" class="sr-only">{{ mark.text }}</span>
    </span>
    <span class="flex gap-2.5 text-base font-medium leading-6 text-white tabular-nums">
      <span v-for="value in values" :key="value">{{ value }}</span>
    </span>
  </component>
</template>
