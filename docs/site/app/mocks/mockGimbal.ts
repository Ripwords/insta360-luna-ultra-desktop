import { GIMBAL_ACTION } from "#layer/utils/gimbal";
import { GIMBAL_REACH, unwrapPan } from "#layer/utils/gimbalAngle";
import {
  concatBytes,
  decodeRaw,
  encodeFloat32,
  readFloat32,
  zigzagDecode,
} from "#layer/utils/protobuf";

const ACTION_SET_ANGLE = 5;
const ACTION_GET_ANGLE = 6;

/** Degrees per second for one joystick unit, and the time a new speed takes to arrive. */
const GAIN = 0.6;
const LAG_S = 0.23;
/** How fast the head goes when told an angle, and how gently it stops there. */
const TOP_SPEED = 75;
const APPROACH = 4;
const STEP_MS = 10;

const EMPTY = new Uint8Array(0);

interface Axis {
  at: number;
  rate: number;
  reach: readonly [number, number];
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * A head that turns the way the real one does: a joystick is a speed it takes a
 * moment to reach, and an angle is somewhere it goes by itself.
 */
export function createMockGimbal() {
  const pan: Axis = { at: 0, rate: 0, reach: GIMBAL_REACH.pan };
  const tilt: Axis = { at: 0, rate: 0, reach: GIMBAL_REACH.tilt };
  let stick = { pan: 0, tilt: 0 };
  let goal: { pan: number; tilt: number } | null = null;
  let clock = Date.now();

  function turn(axis: Axis, units: number, to: number | undefined, seconds: number) {
    const aim =
      to === undefined ? units * GAIN : clamp((to - axis.at) * APPROACH, -TOP_SPEED, TOP_SPEED);
    const lag = to === undefined ? LAG_S : LAG_S / 4;
    axis.rate += (aim - axis.rate) * (1 - Math.exp(-seconds / lag));
    const next = axis.at + axis.rate * seconds;
    axis.at = clamp(next, ...axis.reach);
    if (axis.at !== next) axis.rate = 0;
  }

  /** Nothing happens between two commands that cannot be worked out at the second. */
  function catchUp() {
    const now = Date.now();
    // After a long rest the head has long since arrived
    clock = Math.max(clock, now - 20_000);
    for (; clock + STEP_MS <= now; clock += STEP_MS) {
      turn(pan, stick.pan, goal?.pan, STEP_MS / 1000);
      turn(tilt, stick.tilt, goal?.tilt, STEP_MS / 1000);
    }
  }

  function goTo(angle: { pan: number; tilt: number }) {
    goal = angle;
    stick = { pan: 0, tilt: 0 };
  }

  const numbers = (body: Uint8Array) =>
    new Map(decodeRaw(body).map(({ field, value }) => [field, value]));

  function float(value: number | Uint8Array | undefined): number {
    if (!(value instanceof Uint8Array)) return 0;
    return readFloat32(value) ?? 0;
  }

  return function control(body: Uint8Array): Uint8Array {
    catchUp();
    const request = numbers(body);
    switch (request.get(1)) {
      case GIMBAL_ACTION.MOVE: {
        const vector = request.get(2);
        const axes = numbers(vector instanceof Uint8Array ? vector : EMPTY);
        const axis = (field: number) => zigzagDecode(Number(axes.get(field) ?? 0));
        const next = { pan: axis(2), tilt: axis(1) };
        // The stop that follows a drag must not call off a turn to an angle
        if (goal && next.pan === 0 && next.tilt === 0) return EMPTY;
        goal = null;
        stick = next;
        return EMPTY;
      }
      case GIMBAL_ACTION.RECENTER:
        goTo({ pan: pan.at > 90 ? 180 : 0, tilt: 0 });
        return EMPTY;
      case GIMBAL_ACTION.FLIP:
        goTo({ pan: pan.at > 90 ? 0 : 180, tilt: 0 });
        return EMPTY;
      case ACTION_SET_ANGLE: {
        const angle = request.get(5);
        const axes = numbers(angle instanceof Uint8Array ? angle : EMPTY);
        goTo({ pan: unwrapPan(float(axes.get(3))), tilt: float(axes.get(2)) });
        return EMPTY;
      }
      case ACTION_GET_ANGLE:
        return concatBytes([
          encodeFloat32(2, 0),
          encodeFloat32(3, tilt.at),
          encodeFloat32(4, pan.at > 180 ? pan.at - 360 : pan.at),
        ]);
      default:
        return EMPTY;
    }
  };
}
