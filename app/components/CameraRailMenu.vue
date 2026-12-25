<script setup lang="ts">
import type { DropdownMenuItem } from "@nuxt/ui";
import {
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "reka-ui";
import type { MenuChoice } from "~/utils/railChoices";

/**
 * A rail button that opens a menu of choices, then actions.
 *
 * The choices are radio items by hand, because Nuxt UI's menu only offers
 * checkboxes and these are pick-one lists.
 */
const {
  label,
  icon,
  choices = [],
  items = [],
  side = "right",
  inUse = false,
} = defineProps<{
  label: string;
  icon: string;
  choices?: MenuChoice[];
  items?: DropdownMenuItem[];
  /** Where the menu opens, away from the edge the rail is on. */
  side?: "left" | "right";
  /** Something chosen here is in force, so the button is coloured. */
  inUse?: boolean;
}>();

defineSlots<{
  /** A picture of the option, before its name. */
  "option-leading"?: (props: { value: string }) => unknown;
}>();

const emit = defineEmits<{ chosen: [choice: MenuChoice] }>();

function choose(choice: MenuChoice, value: unknown) {
  if (typeof value !== "string") return;
  emit("chosen", choice);
  void choice.choose(value);
}
</script>

<template>
  <UTooltip :text="label" :content="{ side }">
    <UDropdownMenu :items :content="{ side, align: 'start' }" :ui="{ content: 'dark' }">
      <UButton
        :icon
        color="neutral"
        size="lg"
        variant="ghost"
        class="hover:bg-white/15 hover:text-white active:bg-white/15 data-[state=open]:bg-white/15"
        :class="inUse ? 'text-amber-400' : 'text-white/70'"
        :aria-label="label"
      />

      <template v-if="choices.length > 0" #content-top>
        <DropdownMenuRadioGroup
          v-for="choice in choices"
          :key="choice.title"
          :model-value="choice.current"
          :aria-label="choice.title"
          class="border-b border-default p-1 last:border-b-0"
          @update:model-value="choose(choice, $event)"
        >
          <DropdownMenuLabel class="px-2 py-1.5 text-sm font-semibold text-highlighted">
            {{ choice.title }}
          </DropdownMenuLabel>
          <p v-if="choice.locked" class="max-w-56 px-2 pb-1.5 text-sm text-muted">
            {{ choice.locked }}
          </p>
          <DropdownMenuRadioItem
            v-for="option in choice.options"
            :key="option.value"
            :value="option.value"
            :disabled="Boolean(choice.locked)"
            class="flex min-h-8 w-full cursor-default items-center justify-between gap-4 rounded-md px-2 py-1.5 text-sm text-default outline-none data-disabled:opacity-60 data-highlighted:bg-elevated data-highlighted:text-highlighted"
          >
            <span class="flex items-center gap-3">
              <slot name="option-leading" :value="option.value" />
              {{ option.label }}
            </span>
            <DropdownMenuItemIndicator>
              <UIcon name="i-lucide-check" class="block size-4" />
            </DropdownMenuItemIndicator>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </template>
    </UDropdownMenu>
  </UTooltip>
</template>
