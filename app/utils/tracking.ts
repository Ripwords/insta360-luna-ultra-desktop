import type { FrameBox, Point } from "~/utils/frameRect";
import {
  concatBytes,
  decodeRaw,
  encodeFloat32,
  encodeTag,
  encodeVarint,
  readFloat32,
  WIRE_VARINT,
} from "~/utils/protobuf";
import { getCameraTransport } from "~/utils/transport";

/**
 * Deep Track commands. Numbers and bodies come from captures of the official
 * app published by OpenInstaCine and LunaBridge.
 *
 * An empty 200 reply means only that the request parsed. The camera proves it
 * is tracking by sending a sample with every preview frame.
 */
export const CODE_CLOSE_TRACKING = 231;
export const CODE_OPEN_TRACKING_WITH_RECT = 237;
export const CODE_CANCEL_TRACKING = 238;
export const CODE_SET_TRACK_COMPOSITION = 244;
export const CODE_START_TRACK_AUTO_DETECT = 246;

export type TrackState = "idle" | "tracking" | "lost";

export interface TrackSample {
  state: TrackState;
  box: FrameBox | null;
}

/** Smallest side of a drawn box, as a fraction of the frame. */
const MIN_SIDE = 0.02;

const timestamp = (now: number) => [...encodeTag(1, WIRE_VARINT), ...encodeVarint(now)];

export const encodeTrackBox = (box: FrameBox, now: number): Uint8Array =>
  concatBytes([
    timestamp(now),
    encodeFloat32(2, box.x),
    encodeFloat32(3, box.y),
    encodeFloat32(4, box.w),
    encodeFloat32(5, box.h),
  ]);

/** The official app sends this marker size with every grid point. */
const MARKER = { w: 0.0591, h: 0.1051 };

export const encodeComposition = (point: Point, now: number): Uint8Array =>
  encodeTrackBox({ ...point, ...MARKER }, now);

const COLUMNS = [
  { x: 0.267, name: "left" },
  { x: 0.47, name: "centre" },
  { x: 0.674, name: "right" },
];
const ROWS = [
  { y: 0.224, name: "Top" },
  { y: 0.447, name: "Middle" },
  { y: 0.671, name: "Bottom" },
];

/** The nine places the official app lets you hold a tracked subject. */
export const FRAMING_GRID: (Point & { label: string })[] = ROWS.flatMap((row) =>
  COLUMNS.map((column) => ({ x: column.x, y: row.y, label: `${row.name} ${column.name}` })),
);

/** The box between two corners of a drag, or null if it is too small to mean one. */
export function boxFromDrag(from: Point, to: Point): FrameBox | null {
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const [x1, x2] = [clamp(from.x), clamp(to.x)].sort((a, b) => a - b) as [number, number];
  const [y1, y2] = [clamp(from.y), clamp(to.y)].sort((a, b) => a - b) as [number, number];
  const box = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  return box.w < MIN_SIDE || box.h < MIN_SIDE ? null : box;
}

/**
 * One tracking sample. The published sources agree that 2 is tracking and 3 is
 * a lost subject the camera is still looking for; they disagree about the rest,
 * and none of the rest has a subject to show.
 */
export function decodeTrackSample(body: Uint8Array): TrackSample {
  const fields = decodeRaw(body);
  const code = fields.find((field) => field.field === 2)?.value;
  const state: TrackState = code === 2 ? "tracking" : code === 3 ? "lost" : "idle";
  const rect = fields.find((field) => field.field === 4)?.value;
  if (state === "idle" || !(rect instanceof Uint8Array)) return { state, box: null };

  const sides = [0, 0, 0, 0];
  for (const { field, value } of decodeRaw(rect)) {
    if (field >= 1 && field <= 4 && value instanceof Uint8Array) {
      sides[field - 1] = readFloat32(value) ?? 0;
    }
  }
  const [x, y, w, h] = sides as [number, number, number, number];
  return { state, box: w > 0 && h > 0 ? { x, y, w, h } : null };
}

const send = async (code: number, body: Uint8Array = new Uint8Array(0)) => {
  await getCameraTransport().command(code, body);
};

export const openTracking = (box: FrameBox) =>
  send(CODE_OPEN_TRACKING_WITH_RECT, encodeTrackBox(box, Date.now()));
export const cancelTracking = () => send(CODE_CANCEL_TRACKING);
export const startAutoTracking = () => send(CODE_START_TRACK_AUTO_DETECT);
export const closeAutoTracking = () => send(CODE_CLOSE_TRACKING);
export const setTrackComposition = (point: Point) =>
  send(CODE_SET_TRACK_COMPOSITION, encodeComposition(point, Date.now()));
