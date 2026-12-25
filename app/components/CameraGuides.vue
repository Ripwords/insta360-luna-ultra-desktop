<script setup lang="ts">
import { GUIDE_SIZE, guideShape, spiralTransform } from "~/utils/guides";

/** Lines over the picture to compose by. */
const { guide, turn } = useGuides();
const { hasFrame } = useLiveView();
const layer = useTemplateRef("layer");
const rect = usePictureRect(layer);

const picture = computed(() => {
  if (!hasFrame.value || !rect.value || guide.value === "off") return null;
  const { left, top, width, height } = rect.value;
  return {
    style: { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` },
    shape: guideShape(guide.value, { width, height }),
    transform:
      guide.value === "spiral" ? spiralTransform(turn.value, { width, height }) : undefined,
  };
});
</script>

<template>
  <div ref="layer" class="pointer-events-none absolute inset-0" aria-hidden="true">
    <svg
      v-if="picture"
      :data-guide="guide"
      class="absolute"
      :style="picture.style"
      :viewBox="`0 0 ${GUIDE_SIZE} ${GUIDE_SIZE}`"
      preserveAspectRatio="none"
      fill="none"
    >
      <g :transform="picture.transform">
        <!-- A dark edge under each line keeps it visible on a bright sky -->
        <g :opacity="picture.shape.curve ? 0.45 : 1">
          <path :d="picture.shape.lines" class="stroke-black/35" stroke-width="3" />
          <path :d="picture.shape.lines" class="stroke-white/70" stroke-width="1" />
        </g>
        <template v-if="picture.shape.curve">
          <path :d="picture.shape.curve" class="stroke-black/35" stroke-width="3.5" />
          <path :d="picture.shape.curve" class="stroke-white/85" stroke-width="1.5" />
        </template>
      </g>
    </svg>
  </div>
</template>

<style scoped>
path {
  vector-effect: non-scaling-stroke;
}
</style>
