export interface EncodedImage {
  /** Base64, without a data URL in front. */
  data: string;
  mimeType: string;
}

/** Enough to judge a framing by, and small enough to send around. */
const LONG_EDGE = 1024;
const MIME_TYPE = "image/jpeg";

type Picture = HTMLCanvasElement | HTMLImageElement;

let source: (() => Picture | null) | null = null;

/** Lets others take a frame of what is on screen, until the returned function is called. */
export function offerViewfinder(picture: () => Picture | null): () => void {
  source = picture;
  return () => {
    if (source === picture) source = null;
  };
}

/** The size that fits a long edge, never larger than it came. */
export function sizeWithin(width: number, height: number, longEdge: number) {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The frame on screen, or null when there is none. Throws when the picture may not be read. */
export function grabViewfinder(longEdge = LONG_EDGE): EncodedImage | null {
  const picture = source?.();
  if (!picture) return null;
  const from =
    picture instanceof HTMLImageElement
      ? { width: picture.naturalWidth, height: picture.naturalHeight }
      : picture;
  if (!from.width || !from.height) return null;
  const { width, height } = sizeWithin(from.width, from.height, longEdge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(picture, 0, 0, width, height);
  const [, data] = canvas.toDataURL(MIME_TYPE, 0.8).split(",");
  return data ? { data, mimeType: MIME_TYPE } : null;
}
