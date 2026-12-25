import type { GimbalAngle } from "~/utils/gimbalAngle";

export interface SimulatedGimbalOptions {
  /** Degrees per second for one unit of the joystick. */
  gain: GimbalAngle;
  /** How long the motors take to reach a new speed, in seconds. */
  lag?: number;
  /** How long a command takes to reach the motors, in milliseconds. */
  delay?: number;
  /** Ignore a joystick magnitude below this many units on either axis. */
  deadZone?: number;
  /** A physical obstruction stops the head immediately, even while commands arrive. */
  blocked?: (ms: number) => boolean;
  start?: GimbalAngle;
}

/** The joystick half of the gimbal: whole units in, a speed that follows with a lag. */
export function simulateGimbal({
  gain,
  lag = 0.23,
  delay = 20,
  deadZone = 0,
  blocked,
  start = { pan: 0, tilt: 0 },
}: SimulatedGimbalOptions) {
  const angle = { ...start };
  const rate = { pan: 0, tilt: 0 };
  let units = { pan: 0, tilt: 0 };
  let clock = 0;
  let commands: { at: number; pan: number; tilt: number }[] = [];

  return {
    angle,
    rate,
    command(pan: number, tilt: number) {
      if (!Number.isInteger(pan) || !Number.isInteger(tilt)) throw new Error("units are whole");
      if (Math.abs(pan) > 100 || Math.abs(tilt) > 100) throw new Error("units stop at 100");
      commands.push({ at: clock + delay, pan, tilt });
    },
    advance(ms: number) {
      clock += ms;
      for (const next of commands.filter(({ at }) => at <= clock)) units = next;
      commands = commands.filter(({ at }) => at > clock);
      if (blocked?.(clock)) {
        rate.pan = rate.tilt = 0;
        return;
      }
      for (const axis of ["pan", "tilt"] as const) {
        const aim = Math.abs(units[axis]) < deadZone ? 0 : units[axis] * gain[axis];
        rate[axis] += (aim - rate[axis]) * (1 - Math.exp(-ms / 1000 / lag));
        angle[axis] += (rate[axis] * ms) / 1000;
      }
    },
  };
}

/** The same numbers every run, so a limit that holds once holds always. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}
