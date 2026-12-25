export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** A rectangle in fractions of the camera's frame, from its top-left corner. */
export interface FrameBox extends Point {
  w: number;
  h: number;
}

export interface PixelRect extends Size {
  left: number;
  top: number;
}

/** Where `object-contain` puts a frame inside a stage, or null without both. */
export function containRect(stage: Size, frame: Size | null): PixelRect | null {
  if (!frame || !stage.width || !stage.height || !frame.width || !frame.height) return null;
  const scale = Math.min(stage.width / frame.width, stage.height / frame.height);
  const width = frame.width * scale;
  const height = frame.height * scale;
  return { left: (stage.width - width) / 2, top: (stage.height - height) / 2, width, height };
}

/** A point on the stage as a fraction of the picture. Outside 0..1 is off the picture. */
export const toFrame = (point: Point, rect: PixelRect): Point => ({
  x: (point.x - rect.left) / rect.width,
  y: (point.y - rect.top) / rect.height,
});

export const isInFrame = ({ x, y }: Point): boolean => x >= 0 && x <= 1 && y >= 0 && y <= 1;

/** CSS that lays a frame box over the picture. */
export const boxStyle = (box: FrameBox, rect: PixelRect) => ({
  left: `${rect.left + box.x * rect.width}px`,
  top: `${rect.top + box.y * rect.height}px`,
  width: `${box.w * rect.width}px`,
  height: `${box.h * rect.height}px`,
});
