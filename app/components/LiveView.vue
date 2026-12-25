<script setup lang="ts">
import { useElementSize } from "@vueuse/core";
import { AnnexBDecoder } from "~/utils/annexBDecoder";
import { errorMessage } from "~/utils/errorMessage";
import {
  computeHistogram,
  HISTOGRAM_SAMPLE_EVERY,
  HISTOGRAM_SAMPLE_HEIGHT,
  HISTOGRAM_SAMPLE_WIDTH,
} from "~/utils/histogram";
import { createPreviewUpscaler, outputSize, type PreviewUpscaler } from "~/utils/previewUpscaler";
import { offerViewfinder } from "~/utils/viewfinderFrame";

// The page owns starting and stopping the stream; this component is just the
// decoding surface for whatever the live-view composable is currently serving.
const { active, transport, streamUrl, note, stop, stall, frameDrawn } = useLiveView();

// A VideoFrame is only readable between decode and close, so the histogram is
// sampled here and pushed out, rather than the composable reaching in for it.
const { sampling, publish: publishHistogram } = useHistogram();

const stage = useTemplateRef<HTMLDivElement>("stage");
const { width: stageWidth, height: stageHeight } = useElementSize(stage);
const sharpCanvas = useTemplateRef<HTMLCanvasElement>("sharpCanvas");
const flatCanvas = useTemplateRef<HTMLCanvasElement>("flatCanvas");
const image = useTemplateRef<HTMLImageElement>("image");

/** Undefined until the first frame, null when this system can't do it. */
let upscaler: PreviewUpscaler | null | undefined;
/** A canvas is either WebGL or 2D for good, so there is one of each and one is shown. */
const sharp = ref(false);

onScopeDispose(
  offerViewfinder(
    () => image.value ?? (sharp.value ? upscaler?.snapshot() : flatCanvas.value) ?? null,
  ),
);

/** Tracking and focus are given in fractions of the picture, so it is shared. */
const frameSize = useFrameSize();
function publishSize(width: number, height: number) {
  const known = frameSize.value;
  if (known?.width !== width || known.height !== height) frameSize.value = { width, height };
}
function onImage(event: Event) {
  const { naturalWidth, naturalHeight } = event.target as HTMLImageElement;
  publishSize(naturalWidth, naturalHeight);
  frameDrawn();
}

/** Offscreen scratch the frame is subsampled into before it is binned. */
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleContext: CanvasRenderingContext2D | null = null;
let frameIndex = 0;

/**
 * Bin a decoded frame for the viewfinder histogram.
 *
 * The frame is drawn into a small scratch canvas with smoothing *off*. That
 * matters: scaling 1280x960 down with the browser's default smoothing averages
 * neighbouring pixels, so a blown highlight next to a mid-grey one lands near
 * 200 instead of 255 and the clipping you needed to see disappears. Nearest
 * neighbour takes real pixel values, and 128x96 of them is plenty of sample to
 * hold the shape of a scene.
 */
function sampleHistogram(frame: VideoFrame) {
  if (frameIndex++ % HISTOGRAM_SAMPLE_EVERY !== 0) return;

  if (!sampleCanvas) {
    sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = HISTOGRAM_SAMPLE_WIDTH;
    sampleCanvas.height = HISTOGRAM_SAMPLE_HEIGHT;
    sampleContext = sampleCanvas.getContext("2d", { willReadFrequently: true });
    if (sampleContext) sampleContext.imageSmoothingEnabled = false;
  }
  if (!sampleContext) return;

  sampleContext.drawImage(frame, 0, 0, HISTOGRAM_SAMPLE_WIDTH, HISTOGRAM_SAMPLE_HEIGHT);
  const { data } = sampleContext.getImageData(
    0,
    0,
    HISTOGRAM_SAMPLE_WIDTH,
    HISTOGRAM_SAMPLE_HEIGHT,
  );
  publishHistogram(computeHistogram(data));
}
let abort: AbortController | null = null;

const player = new AnnexBDecoder({
  frame: paint,
  note,
  fatal: stall,
});

function drawSharp(frame: VideoFrame): boolean {
  if (upscaler === undefined && sharpCanvas.value) {
    upscaler = createPreviewUpscaler(sharpCanvas.value);
  }
  if (!upscaler) return false;
  const size = outputSize(
    { width: frame.displayWidth, height: frame.displayHeight },
    { width: stageWidth.value, height: stageHeight.value },
    window.devicePixelRatio,
  );
  return upscaler.draw(frame, size);
}

function drawFlat(frame: VideoFrame) {
  const element = flatCanvas.value;
  if (!element) return;
  if (element.width !== frame.displayWidth) element.width = frame.displayWidth;
  if (element.height !== frame.displayHeight) element.height = frame.displayHeight;
  element.getContext("2d")?.drawImage(frame, 0, 0);
}

function paint(frame: VideoFrame) {
  try {
    if (!flatCanvas.value) return;
    sharp.value = drawSharp(frame);
    if (!sharp.value) drawFlat(frame);
    publishSize(frame.displayWidth, frame.displayHeight);
    frameDrawn();
    // Sample before closing: after this the frame's pixels are gone. Guarded so
    // a hidden histogram costs nothing at all.
    if (sampling.value) sampleHistogram(frame);
  } finally {
    frame.close();
  }
}

async function consumeAnnexB(url: string) {
  abort = new AbortController();
  const { signal } = abort;
  const response = await fetch(url, { signal });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("the local stream returned no body");

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      if (!signal.aborted) stall("The preview stopped.");
      return;
    }
    if (value && !player.push(value)) return;
  }
}

function reset() {
  abort?.abort();
  abort = null;
  player.reset();
  frameIndex = 0;
  frameSize.value = null;
}

watch([active, transport, streamUrl], async ([on, kind, url]) => {
  if (!on || kind !== "annexb" || !url) {
    reset();
    return;
  }
  reset();
  try {
    await consumeAnnexB(url);
  } catch (cause) {
    if ((cause as Error)?.name === "AbortError") return;
    note(`Stream read failed: ${errorMessage(cause, "unknown reason")}`);
    if (streamUrl.value === url) stall("The preview broke off.");
  }
});

onBeforeUnmount(() => {
  reset();
  upscaler?.dispose();
  upscaler = null;
  void stop();
});
</script>

<template>
  <div ref="stage" class="size-full">
    <img
      v-if="active && transport === 'mjpeg' && streamUrl"
      ref="image"
      :src="streamUrl"
      alt="Live preview from the camera"
      class="size-full object-contain"
      @load="onImage"
      @error="stall('The preview broke off.')"
    />
    <canvas
      v-show="active && transport === 'annexb' && sharp"
      ref="sharpCanvas"
      class="size-full object-contain"
    />
    <canvas
      v-show="active && transport === 'annexb' && !sharp"
      ref="flatCanvas"
      class="size-full object-contain"
    />
  </div>
</template>
