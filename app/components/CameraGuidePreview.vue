<script setup lang="ts">
import { type Guide, GUIDE_SIZE, guideShape, spiralTransform } from "~/utils/guides";

/** A guide in a small 16:9 frame, drawn from the same lines as on the picture. */
const { guide, turn = 0 } = defineProps<{ guide: Guide; turn?: number }>();

const FRAME = { width: 48, height: 27 };

const shape = computed(() => guideShape(guide, FRAME));
const transform = computed(() => (guide === "spiral" ? spiralTransform(turn, FRAME) : undefined));
</script>

<template>
  <svg
    :width="FRAME.width"
    :height="FRAME.height"
    :viewBox="`0 0 ${GUIDE_SIZE} ${GUIDE_SIZE}`"
    preserveAspectRatio="none"
    fill="none"
    stroke="currentColor"
    class="block shrink-0 rounded-xs bg-white/5 ring ring-white/30"
    aria-hidden="true"
  >
    <g :transform>
      <path v-if="shape.lines" :d="shape.lines" :opacity="shape.curve ? 0.45 : 0.8" />
      <path v-if="shape.curve" :d="shape.curve" />
    </g>
  </svg>
</template>

<style scoped>
path {
  vector-effect: non-scaling-stroke;
}
</style>
