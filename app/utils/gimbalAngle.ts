import { CODE_GIMBAL_CONTROL } from "~/utils/gimbal";
import {
  concatBytes,
  decodeRaw,
  encodeFloat32,
  encodeLengthDelimited,
  encodeTag,
  encodeVarint,
  readFloat32,
  WIRE_32BIT,
  WIRE_VARINT,
} from "~/utils/protobuf";
import { getCameraTransport } from "~/utils/transport";

/**
 * Where the gimbal points, in degrees relative to the handle. Positive pan is
 * right and positive tilt is up. The camera also has a roll, which always reads
 * zero, so it is written as zero and never read.
 */
export interface GimbalAngle {
  pan: number;
  tilt: number;
}

const ACTION_SET_ANGLE = 5;
const ACTION_GET_ANGLE = 6;

/** The stops, as other projects measured them on a Luna Ultra. Pan is unwrapped. */
export const GIMBAL_REACH = { pan: [-58, 234], tilt: [-57, 90] } as const;

/** The middle of the arc the gimbal cannot turn through, in degrees. */
const PAN_GAP_CENTRE = -92;

const wrap = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/**
 * Pan on one unbroken line from stop to stop. The camera reports -180 to 180,
 * which jumps in the middle of the gimbal's travel, so two positions either
 * side of the jump cannot be subtracted as they come.
 */
export const unwrapPan = (pan: number): number => {
  const wrapped = wrap(pan);
  return wrapped < PAN_GAP_CENTRE ? wrapped + 360 : wrapped;
};

export function angleWithinReach({ pan, tilt }: GimbalAngle): boolean {
  const line = unwrapPan(pan);
  const [left, right] = GIMBAL_REACH.pan;
  const [down, up] = GIMBAL_REACH.tilt;
  return line >= left && line <= right && tilt >= down && tilt <= up;
}

/**
 * Each of these is planned by the camera as a move of its own, with a start and
 * a stop, so a stream of them judders. Use it to go somewhere, not to glide.
 */
export function encodeGimbalAngle({ pan, tilt }: GimbalAngle): Uint8Array {
  const angle = concatBytes([
    encodeFloat32(1, 0),
    encodeFloat32(2, tilt),
    encodeFloat32(3, wrap(pan)),
  ]);
  return concatBytes([
    [...encodeTag(1, WIRE_VARINT), ...encodeVarint(ACTION_SET_ANGLE)],
    encodeLengthDelimited(5, angle),
  ]);
}

/** The answer counts its axes one field later than the request does. */
export function decodeGimbalAngle(body: Uint8Array): GimbalAngle | null {
  const axes = new Map<number, number>();
  for (const { field, wire, value } of decodeRaw(body)) {
    if (wire !== WIRE_32BIT || typeof value === "number") continue;
    const degrees = readFloat32(value);
    if (degrees === null || !Number.isFinite(degrees)) return null;
    axes.set(field, degrees);
  }
  if (axes.size === 0) return null;
  return { pan: axes.get(4) ?? 0, tilt: axes.get(3) ?? 0 };
}

/** Null when the camera answered without an angle. */
export async function readGimbalAngle(): Promise<GimbalAngle | null> {
  const body = concatBytes([[...encodeTag(1, WIRE_VARINT), ...encodeVarint(ACTION_GET_ANGLE)]]);
  return decodeGimbalAngle(await getCameraTransport().command(CODE_GIMBAL_CONTROL, body));
}

export async function sendGimbalAngle(angle: GimbalAngle): Promise<void> {
  await getCameraTransport().command(CODE_GIMBAL_CONTROL, encodeGimbalAngle(angle));
}
