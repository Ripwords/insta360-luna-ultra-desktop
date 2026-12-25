<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import { GUIDES, isGuide } from "~/utils/guides";
import type { MenuChoice } from "~/utils/railChoices";

const { guide, turn, choose, turnSpiral } = useGuides();

const label = computed(
  () => `Grid: ${GUIDES.find(({ value }) => value === guide.value)?.label ?? "None"}`,
);

const choices = computed<MenuChoice[]>(() => [
  {
    title: "Grid",
    options: [...GUIDES],
    current: guide.value,
    choose: (value) => isGuide(value) && choose(value),
  },
]);

const items = computed<DropdownMenuItem[]>(() =>
  guide.value === "spiral"
    ? [
        {
          label: "Turn the spiral",
          icon: "i-lucide-rotate-cw",
          onSelect: (event: Event) => {
            event.preventDefault();
            turnSpiral();
          },
        },
      ]
    : [],
);
</script>

<template>
  <CameraRailMenu
    :label
    icon="i-lucide-frame"
    side="left"
    :in-use="guide !== 'off'"
    :choices
    :items
  >
    <template #option-leading="{ value }">
      <CameraGuidePreview v-if="isGuide(value)" :guide="value" :turn />
    </template>
  </CameraRailMenu>
</template>
