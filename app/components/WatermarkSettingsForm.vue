<script setup lang="ts">
import { WATERMARK_POSITIONS, type WatermarkPosition } from "~/utils/watermark";

const {
  note = "The official watermark is rendered into JPEG photos. RAW files and videos transfer untouched.",
} = defineProps<{ previewSrc?: string; note?: string }>();

const { settings } = useWatermarkSettings();

const positionLabels: Record<WatermarkPosition, string> = {
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-center": "Bottom center",
  "bottom-right": "Bottom right",
};

const anchorClasses: Record<WatermarkPosition, string> = {
  "top-left": "left-2 top-2",
  "top-right": "right-2 top-2",
  "bottom-left": "bottom-2 left-2",
  "bottom-center": "bottom-2 left-1/2 -translate-x-1/2",
  "bottom-right": "bottom-2 right-2",
};
</script>

<template>
  <div class="@container/watermark space-y-4">
    <USwitch
      v-model="settings.enabled"
      label="Apply Luna Ultra watermark"
      size="md"
      :description="note"
      :ui="
        $slots.reset
          ? {
              root: 'flex-row-reverse items-center justify-between gap-4',
              wrapper: 'ms-0 min-w-0',
              label: 'text-highlighted',
              description: 'mt-1',
              base: 'focus-visible:outline-primary focus-visible:outline-offset-2',
            }
          : undefined
      "
    />

    <div
      v-if="settings.enabled"
      class="grid min-w-0 grid-cols-1 items-center gap-4"
      :class="
        $slots.reset
          ? '@md/watermark:grid-cols-[minmax(0,1.5fr)_minmax(11rem,1fr)] @md/watermark:gap-8'
          : '@md/watermark:grid-cols-[minmax(0,1fr)_8rem]'
      "
    >
      <WatermarkCanvas :src="previewSrc" />
      <div class="flex flex-wrap items-center justify-between gap-2 @md/watermark:flex-col">
        <fieldset class="min-w-0" :class="$slots.reset ? 'w-44 @md/watermark:w-full' : 'w-32'">
          <legend class="mb-2 flex w-full flex-wrap justify-between gap-x-3 text-sm font-medium">
            Position
            <span v-if="$slots.reset" class="font-normal text-muted">{{
              positionLabels[settings.position]
            }}</span>
          </legend>
          <div
            class="relative rounded-lg border border-default bg-muted"
            :class="$slots.reset ? 'aspect-video' : 'h-20'"
          >
            <button
              v-for="position in WATERMARK_POSITIONS"
              :key="position"
              type="button"
              class="absolute flex cursor-pointer items-center justify-center rounded-sm border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :class="[
                anchorClasses[position],
                $slots.reset ? 'size-8' : 'size-6',
                settings.position === position
                  ? 'border-transparent bg-primary text-inverted'
                  : 'border-default bg-default text-muted hover:border-accented hover:text-default',
              ]"
              :aria-label="positionLabels[position]"
              :aria-pressed="settings.position === position"
              @click="settings.position = position"
            >
              <span class="block size-2 rounded-[2px] bg-current" />
            </button>
          </div>
          <p v-if="!$slots.reset" class="mt-2 text-sm text-muted">
            {{ positionLabels[settings.position] }}
          </p>
        </fieldset>
        <slot name="reset" />
      </div>
    </div>
    <slot v-else name="reset" />
  </div>
</template>
