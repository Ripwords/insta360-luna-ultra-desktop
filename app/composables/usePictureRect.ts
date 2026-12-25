import { type MaybeComputedElementRef, useElementSize } from "@vueuse/core";
import { containRect, type Size } from "~/utils/frameRect";

/** The size of the picture being shown, or null when there is none. */
export const useFrameSize = () => useState<Size | null>("liveview-frame-size", () => null);

/** Where the picture sits inside a layer that covers the whole viewfinder. */
export function usePictureRect(layer: MaybeComputedElementRef) {
  const frame = useFrameSize();
  const { width, height } = useElementSize(layer);
  return computed(() => containRect({ width: width.value, height: height.value }, frame.value));
}
