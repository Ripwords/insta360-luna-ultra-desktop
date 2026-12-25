import type { FrameBox, Point, Size } from "~/utils/frameRect";
import { writePhotographyOptions } from "~/utils/lunaSettings";

/** Side of the focus square, as a fraction of the frame's short side. */
const FOCUS_SIDE = 0.1545;

/** The focus square around a tap: square in pixels, and kept inside the frame. */
export function focusBox(tap: Point, frame: Size): FrameBox {
  const side = FOCUS_SIDE * Math.min(frame.width, frame.height);
  const w = side / frame.width;
  const h = side / frame.height;
  const place = (centre: number, size: number) =>
    Math.min(1 - size, Math.max(0, centre - size / 2));
  return { x: place(tap.x, w), y: place(tap.y, h), w, h };
}

/**
 * Focus once on a box. It travels as photography option 94, which is a trigger
 * rather than a setting: there is nothing to read back, so the camera listing
 * the option as accepted is all the confirmation there is.
 */
export async function focusOn(mode: string, box: FrameBox): Promise<boolean> {
  const accepted = await writePhotographyOptions(mode, ["AF_TRIGGER_PARAMS"], {
    af_trigger_params: { trigger: 1, x: box.x, y: box.y, width: box.w, height: box.h },
  });
  return accepted.includes("AF_TRIGGER_PARAMS");
}
