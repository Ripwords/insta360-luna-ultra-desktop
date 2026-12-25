<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { type LensChoice, TELE_SCALE } from "~/utils/lens";

/**
 * What is fitted in front of the lens. The camera reports it; the choice here
 * is for when it does not, or gets the telephoto converter wrong, because the
 * zoom numbers depend on it.
 */
const { info, choice, scale, summary, choose } = useLens();
useLensDetection();

const OPTIONS: { value: LensChoice; label: string }[] = [
  { value: "auto", label: "Detect automatically" },
  { value: "none", label: "No converter" },
  { value: "tele", label: `Telephoto converter (${TELE_SCALE}x)` },
];

const reported = computed(() => info.value?.label ?? "Nothing reported");

const items = computed<DropdownMenuItem[][]>(() => [
  [
    { type: "label", label: `In use: ${summary.value}` },
    // What was chosen by hand hides what the camera says, so say it too
    ...(choice.value === "auto"
      ? []
      : [{ type: "label" as const, label: `Camera reports: ${reported.value}` }]),
  ],
  OPTIONS.map(({ value, label }) => ({
    type: "checkbox",
    label,
    checked: choice.value === value,
    onSelect: () => choose(value),
  })),
]);
</script>

<template>
  <UDropdownMenu :items :content="{ side: 'left', align: 'end' }" :ui="{ content: 'dark' }">
    <UTooltip :text="`Lens: ${summary}`" :content="{ side: 'left' }">
      <UButton
        icon="i-lucide-aperture"
        color="neutral"
        size="lg"
        variant="ghost"
        class="hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15"
        :class="scale > 1 ? 'text-amber-400' : 'text-white/70'"
        :aria-label="`Lens accessory: ${summary}`"
      />
    </UTooltip>
  </UDropdownMenu>
</template>
