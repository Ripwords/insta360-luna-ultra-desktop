import { unwrapPan, type GimbalAngle } from "~/utils/gimbalAngle";

/** One end of a camera move. Zoom is null when the camera has not said what it is. */
export interface MovePoint extends GimbalAngle {
  zoom: number | null;
}

/** The slowest gimbal still needs this long to start and stop without a jerk. */
export const MOVE_MIN_SECONDS = 2;

/** How long the motors take to reach a new speed, in seconds. */
const LAG = 0.23;

/** Joystick units a planned move may use. The rest is kept for corrections. */
const PLANNED_UNITS = 60;
const MAX_UNITS = 100;

/** Below this many degrees, or this share of zoom, two points are the same picture. */
const SAME_DEGREES = 1;
const SAME_ZOOM = 0.03;

/** Each ramp covers half as much ground as cruising for the same share of the time. */
const profile = (start: number, end: number) => ({
  start,
  end,
  peak: 1 / (1 - (start + end) / 2),
});

export const MOVE_CURVES = {
  Smooth: profile(0.3, 0.3),
  Steady: profile(0.15, 0.15),
  "Slow start": profile(0.6, 0.3),
  "Slow finish": profile(0.3, 0.6),
  Dramatic: profile(0.5, 0.5),
};
export type MoveCurve = keyof typeof MOVE_CURVES;

/**
 * Progress from 0 to 1 over a time from 0 to 1, with its speed and
 * acceleration: a soft start, a steady middle and a soft stop.
 */
export function ease(
  time: number,
  curve: MoveCurve = "Smooth",
): { s: number; v: number; a: number } {
  const { start, end, peak } = MOVE_CURVES[curve];
  // Measure from the other end after the midpoint of the cruise.
  const reverse = time > (1 + start - end) / 2;
  const u = Math.max(0, reverse ? 1 - time : time);
  const ramp = reverse ? end : start;
  const x = Math.min(1, u / ramp);
  const s = u >= ramp ? peak * (u - ramp / 2) : peak * ramp * (x ** 3 - x ** 4 / 2);
  const a = (peak * 6 * x * (1 - x)) / ramp;
  return {
    s: reverse ? 1 - s : s,
    v: peak * x ** 2 * (3 - 2 * x),
    a: reverse && a !== 0 ? -a : a,
  };
}

export interface MovePath {
  from: GimbalAngle;
  to: GimbalAngle;
  seconds: number;
  curve: MoveCurve;
}

/** Pan goes on one line here, so that every later subtraction is the way round the gimbal can turn. */
export const movePath = (
  from: GimbalAngle,
  to: GimbalAngle,
  seconds: number,
  curve: MoveCurve = "Smooth",
): MovePath => ({
  from: { pan: unwrapPan(from.pan), tilt: from.tilt },
  to: { pan: unwrapPan(to.pan), tilt: to.tilt },
  seconds,
  curve,
});

interface AxisTarget {
  at: number;
  rate: number;
  accel: number;
}

export function pathAt(
  { from, to, seconds, curve }: MovePath,
  t: number,
): { pan: AxisTarget; tilt: AxisTarget } {
  const { s, v, a } = ease(t / seconds, curve);
  const axis = (start: number, end: number): AxisTarget => ({
    at: start + (end - start) * s,
    rate: ((end - start) * v) / seconds,
    accel: ((end - start) * a) / seconds ** 2,
  });
  return { pan: axis(from.pan, to.pan), tilt: axis(from.tilt, to.tilt) };
}

/** Equal ratios in equal steps, which is what an even zoom looks like. */
export const zoomAt = (from: number, to: number, progress: number): number =>
  from * (to / from) ** progress;

export function zoomDiffers(a: MovePoint, b: MovePoint): boolean {
  if (a.zoom === null || b.zoom === null) return false;
  return Math.abs(b.zoom / a.zoom - 1) > SAME_ZOOM;
}

export const samePoint = (a: MovePoint, b: MovePoint): boolean =>
  Math.abs(unwrapPan(a.pan) - unwrapPan(b.pan)) < SAME_DEGREES &&
  Math.abs(a.tilt - b.tilt) < SAME_DEGREES &&
  !zoomDiffers(a, b);

const moveDistance = (from: GimbalAngle, to: GimbalAngle) =>
  Math.hypot(unwrapPan(to.pan) - unwrapPan(from.pan), to.tilt - from.tilt);

/** Approximate horizontal field of view in degrees at 20 mm equivalent. */
const horizontalFov = (zoom: number) => (2 * Math.atan(18 / (20 * zoom)) * 180) / Math.PI;

/** Match the peak speed of Smooth at ten seconds per screen width at the tighter end. */
function framingSeconds(degrees: number, zoom: number, curve: MoveCurve): number {
  const relativePeak = MOVE_CURVES[curve].peak / MOVE_CURVES.Smooth.peak;
  return Math.ceil((10 * degrees * relativePeak) / horizontalFov(zoom));
}

export function comfortableSeconds(
  from: MovePoint,
  to: MovePoint,
  curve: MoveCurve = "Smooth",
): number | null {
  if (from.zoom === null || to.zoom === null) return null;
  return framingSeconds(moveDistance(from, to), Math.max(from.zoom, to.zoom), curve);
}

/** The quickest this gimbal can glide between two points, in seconds. */
export function shortestSeconds(
  from: GimbalAngle,
  to: GimbalAngle,
  gain: GimbalAngle,
  curve: MoveCurve = "Smooth",
): number {
  const path = movePath(from, to, 1, curve);
  const { start, end, peak } = MOVE_CURVES[curve];
  const ramp = Math.min(start, end);
  const axis = (name: "pan" | "tilt") => {
    const way = Math.abs(path.to[name] - path.from[name]);
    const top = PLANNED_UNITS * Math.abs(gain[name]);
    // Bound rate + LAG * acceleration. The cubic speed ramp's steepest slope is 1.5.
    const cruise = way * peak;
    const launch = (way * LAG * peak * 1.5) / ramp;
    return (cruise + Math.sqrt(cruise ** 2 + 4 * top * launch)) / (2 * top);
  };
  // Even the shorter ramps need as much motor response time as the shortest Smooth move.
  const minRamp = MOVE_MIN_SECONDS * MOVE_CURVES.Smooth.start;
  return Math.max(MOVE_MIN_SECONDS, minRamp / ramp, axis("pan"), axis("tilt"));
}

/** Keep the pace of the full move when previewing from somewhere along the way. */
export function previewSeconds(
  from: MovePoint,
  to: MovePoint,
  other: MovePoint | null,
  seconds: number,
  gain: GimbalAngle,
  curve: MoveCurve,
): number {
  const shortest = shortestSeconds(from, to, gain, curve);
  // Don't let small reading errors change a full preview, including a zoom-only move.
  if (other && samePoint(from, other)) return Math.max(shortest, seconds);
  const full = other ? moveDistance(other, to) : 0;
  const distance = moveDistance(from, to);
  const pace =
    full >= SAME_DEGREES
      ? seconds * (distance / full)
      : framingSeconds(distance, Math.max(from.zoom ?? 1, to.zoom ?? 1), curve);
  return Math.max(shortest, pace);
}

/** How hard an error is corrected: degrees per second for each degree. */
const CORRECTION = 1.5;
/** Extra joystick units per tick. A correction can let go immediately. */
const CORRECTION_STEP = 2;
/** A large miss makes this run unreliable as a speed measurement for the next one. */
const RELEARN_DEGREES = 2;
const SWEEP_NOISE = 0.05;
const TICK_MS = 40;

/** A reading that took longer than this could be from anywhere along the way. */
const READING_MAX_TRIP_MS = 250;
/** Without a reading for this long the move is blind. */
const SILENT_MS = 400;

/** This far off the path for this long means that the head is not following. */
const STUCK_DEGREES = 5;
const STUCK_MS = 700;

const ARRIVED_DEGREES = 0.12;
const CLOSE_DEGREES = 0.5;
/** The most time spent on closing in on B once the path has ended. */
const ARRIVE_LIMIT_MS = 600;

const LEARN_SPAN_MS = 300;
/** Less travel than this between two readings says more about their noise than about the speed. */
const LEARN_MIN_TRAVEL = 2;
/** While the speed is only a guess, even a rough reading beats it. */
const LEARN_MIN_TRAVEL_GUESSED = 0.5;
const LEARN_FADE = 0.97;
const LEARN_START_WEIGHT = 30;
/** What a guess weighs, which is next to nothing beside the first readings. */
const LEARN_GUESS_WEIGHT = 1;
/** With this much seen, the speed is known and no longer a guess. */
const LEARN_KNOWN_WEIGHT = 30;
const GAIN_MIN = 0.02;
const GAIN_MAX = 3;

interface Travel {
  at: number;
  /** Where one degree per second per unit would have taken the head. */
  travel: number;
}

/** One axis of the head: what it was told, where that has taken it, and how fast it turns. */
function createAxis(startGain: number, startedAt: number, guessed: boolean) {
  const startWeight = guessed ? LEARN_GUESS_WEIGHT : LEARN_START_WEIGHT;
  let along = startGain * startWeight;
  let weight = startWeight;
  let sent = 0;
  let wanted = 0;
  let carry = 0;
  let response = 0;
  let last = startedAt;
  let travelled: Travel[] = [{ at: startedAt, travel: 0 }];
  let blockedAt: number | null = null;
  let seen: { at: number; travel: number; angle: number }[] = [];

  /** Only a guess can turn out to have the wrong direction. */
  function gain(): number {
    const measured = along / weight;
    const sign = Math.sign(guessed ? measured : startGain) || 1;
    return sign * Math.min(GAIN_MAX, Math.max(GAIN_MIN, sign * measured));
  }

  function travelAt(when: number): number {
    const after = travelled.findIndex(({ at }) => at >= when);
    if (after === 0) return travelled[0]!.travel;
    const newest = travelled.at(-1)!;
    if (after < 0) return newest.travel + (response * (when - newest.at)) / 1000;
    const [a, b] = [travelled[after - 1]!, travelled[after]!];
    return a.travel + ((b.travel - a.travel) * (when - a.at)) / (b.at - a.at);
  }

  const known = () => !guessed || weight > LEARN_KNOWN_WEIGHT;

  return {
    gain,
    known,
    wanted: () => wanted,
    /** Where the head comes to rest if it is told to stop now. Null before the first reading. */
    restsAt(now: number): number | null {
      const latest = seen.at(-1);
      if (!latest) return null;
      return latest.angle + gain() * (travelAt(now) - latest.travel + response * LAG);
    },
    read(angle: number, at: number, minMotion = 0) {
      const now = { at, travel: travelAt(at), angle };
      const before = seen.findLast((old) => at - old.at >= LEARN_SPAN_MS);
      // A blocked head would teach the sweep a near-zero gain and drive even
      // the planned speed to full stick. Start measuring afresh when it moves.
      if (before && Math.abs(angle - before.angle) < minMotion) blockedAt = angle;
      if (blockedAt !== null) {
        if (Math.abs(angle - blockedAt) >= minMotion) blockedAt = null;
        seen = [now];
        return;
      }
      seen = [...seen.filter((old) => at - old.at < LEARN_SPAN_MS * 2), now];
      if (!before) return;
      const travel = now.travel - before.travel;
      if (Math.abs(travel) < (known() ? LEARN_MIN_TRAVEL : LEARN_MIN_TRAVEL_GUESSED)) return;
      along = along * LEARN_FADE + (angle - before.angle) * travel;
      weight = weight * LEARN_FADE + travel ** 2;
    },
    /** Bring the model of the head up to this moment. */
    advance(now: number) {
      const ms = now - last;
      const keep = Math.exp(-ms / 1000 / LAG);
      const travel =
        travelled.at(-1)!.travel + (sent * ms) / 1000 + (response - sent) * LAG * (1 - keep);
      response = sent + (response - sent) * keep;
      travelled = [...travelled.filter(({ at }) => now - at < 1000), { at: now, travel }];
      carry = Math.min(1, Math.max(-1, carry + ((wanted - sent) * ms) / TICK_MS));
      last = now;
    },
    /** Whole units for the next tick. What rounding leaves over goes into the ones after it. */
    send(units: number): number {
      wanted = Math.min(MAX_UNITS, Math.max(-MAX_UNITS, units));
      sent = Math.min(MAX_UNITS, Math.max(-MAX_UNITS, Math.round(wanted + carry))) || 0;
      return sent;
    },
  };
}

export type MoveHealth = "following" | "arrived" | "silent" | "stuck";

export interface MoveController {
  /** An angle the camera gave, with when it was asked and when it came. */
  read(angle: GimbalAngle, askedAt: number, answeredAt: number): void;
  /** Joystick units for each axis, whole numbers. */
  steer(now: number): { pan: number; tilt: number };
  health(now: number): MoveHealth;
  /** How fast this gimbal turns, in degrees per second for one unit. Null if the measurement is unreliable. */
  gain(): GimbalAngle | null;
}

/** Ignores an answer that says too little about when it was true, or that a newer one has overtaken. */
function createReader(startedAt: number, take: (angle: GimbalAngle, at: number) => void) {
  let heardAt = startedAt;
  let readingFrom = startedAt - 1;
  return {
    silent: (now: number) => now - heardAt > SILENT_MS,
    read(angle: GimbalAngle, askedAt: number, answeredAt: number) {
      const at = (askedAt + answeredAt) / 2;
      if (answeredAt - askedAt > READING_MAX_TRIP_MS || at <= readingFrom) return;
      heardAt = answeredAt;
      readingFrom = at;
      take({ pan: unwrapPan(angle.pan), tilt: angle.tilt }, at);
    },
  };
}

/**
 * Glides the head along a path with the joystick, which is a speed and not a
 * position. Most of the speed comes from the path itself. The readings only
 * correct what is left, and teach it how fast this gimbal turns.
 *
 * All times are milliseconds on one clock.
 */
export function createMoveController(options: {
  path: MovePath;
  endZoom?: number | null;
  gain: GimbalAngle;
  startedAt: number;
}): MoveController {
  const { path, startedAt } = options;
  const target = (when: number) => pathAt(path, (when - startedAt) / 1000);
  const pan = createAxis(options.gain.pan, startedAt, false);
  const tilt = createAxis(options.gain.tilt, startedAt, false);
  let error: GimbalAngle = { pan: 0, tilt: 0 };
  let onPathAt = startedAt;
  let distance = Infinity;
  let reliable = true;
  const correction = { pan: 0, tilt: 0 };
  // Half a degree shows at long focal lengths. Allow about 3% of the frame,
  // leaving some room for noise around the normal arrival threshold.
  const tolerance = Math.min(
    CLOSE_DEGREES,
    Math.max(0.2, horizontalFov(options.endZoom ?? 1) * 0.03),
  );

  const reader = createReader(startedAt, (angle, at) => {
    pan.read(angle.pan, at, SWEEP_NOISE);
    tilt.read(angle.tilt, at, SWEEP_NOISE);
    const wanted = target(at);
    error = { pan: wanted.pan.at - angle.pan, tilt: wanted.tilt.at - angle.tilt };
    distance = Math.hypot(path.to.pan - angle.pan, path.to.tilt - angle.tilt);
    const off = Math.hypot(error.pan, error.tilt);
    if (off >= RELEARN_DEGREES) reliable = false;
    if (off < STUCK_DEGREES) onPathAt = at;
  });

  return {
    read: reader.read,
    steer(now) {
      const wanted = target(now);
      const units = (name: "pan" | "tilt", axis: typeof pan) => {
        axis.advance(now);
        const { rate, accel } = wanted[name];
        const gain = axis.gain();
        const planned = (rate + accel * LAG) / gain;
        const aim = (error[name] * CORRECTION) / gain;
        const direction = Math.sign(aim);
        const previous = Math.max(0, direction * correction[name]);
        correction[name] = direction * Math.min(Math.abs(aim), previous + CORRECTION_STEP);
        return axis.send(planned + correction[name]);
      };
      return {
        pan: units("pan", pan),
        tilt: units("tilt", tilt),
      };
    },
    health(now) {
      const past = now - startedAt - path.seconds * 1000;
      if (reader.silent(now)) return "silent";
      if (now - onPathAt > STUCK_MS) return "stuck";
      if (past < 0) return "following";
      // A head catching up can pass through B with enough speed to coast well past it.
      const rest = Math.hypot(
        path.to.pan - (pan.restsAt(now) ?? Infinity),
        path.to.tilt - (tilt.restsAt(now) ?? Infinity),
      );
      if (distance < ARRIVED_DEGREES && rest <= tolerance) return "arrived";
      if (past < ARRIVE_LIMIT_MS) return "following";
      return distance <= tolerance && rest <= tolerance ? "arrived" : "stuck";
    },
    gain: () => (reliable ? { pan: pan.gain(), tilt: tilt.gain() } : null),
  };
}

/** What most of these gimbals do, until this one has shown its own speed. */
export const USUAL_GAIN: GimbalAngle = { pan: 0.6, tilt: 0.6 };

/** How fast the head goes to a point, in degrees per second, and how softly it gets there. */
const APPROACH_SPEED = 36;
const APPROACH_ACCEL = 20;
/**
 * The same limit in joystick units per second, which is what a slow gimbal runs
 * into. Lower for as long as nobody knows what a unit does.
 */
const APPROACH_SLEW = 50;
const APPROACH_SLEW_GUESSED = 25;
/** The last bit of the way fades out: degrees per second for each degree left. */
const APPROACH_FADE = 2;

const APPROACH_DEGREES = 0.15;
/** Slow enough that stopping here is not a jolt. */
const APPROACH_SLOW_UNITS = 3;
/** Nearly at rest, in degrees from one reading to the next. */
const APPROACH_STILL_DEGREES = 0.08;
/** Not getting any closer for this long means that this is as close as it gets. */
const APPROACH_STALL_MS = 2000;
const APPROACH_STALL_DEGREES = 0.2;

/**
 * Takes the head to a point and to rest there, from wherever it is.
 *
 * Without a known speed there is no time to plan for, so this plans none. It
 * speeds up gently in joystick units, which is gentle on any gimbal, and has
 * learned what a unit does by the time it has to slow down.
 */
export function createApproach(options: {
  to: GimbalAngle;
  gain: GimbalAngle | null;
  startedAt: number;
}): MoveController {
  const { startedAt } = options;
  const to = { pan: unwrapPan(options.to.pan), tilt: options.to.tilt };
  const start = options.gain ?? USUAL_GAIN;
  const pan = createAxis(start.pan, startedAt, !options.gain);
  const tilt = createAxis(start.tilt, startedAt, !options.gain);
  let away = Infinity;
  let moved = 0;
  let at: GimbalAngle | null = null;
  let closest = Infinity;
  let closerAt = startedAt;
  let last = startedAt;

  const reader = createReader(startedAt, (angle, when) => {
    pan.read(angle.pan, when);
    tilt.read(angle.tilt, when);
    moved = at ? Math.hypot(angle.pan - at.pan, angle.tilt - at.tilt) : Infinity;
    at = angle;
    away = Math.hypot(to.pan - angle.pan, to.tilt - angle.tilt);
    if (away > closest - APPROACH_STALL_DEGREES) return;
    closest = away;
    closerAt = when;
  });

  function units(axis: typeof pan, target: number, now: number, seconds: number): number {
    axis.advance(now);
    const rest = axis.restsAt(now);
    if (rest === null) return axis.send(0);
    const gain = axis.gain();
    const left = Math.abs(target - rest);
    const slew = axis.known() ? APPROACH_SLEW : APPROACH_SLEW_GUESSED;
    const accel = Math.min(APPROACH_ACCEL, slew * Math.abs(gain));
    const speed = Math.min(APPROACH_SPEED, left * APPROACH_FADE, Math.sqrt(left * accel));
    const aim = (Math.sign(target - rest) * speed) / gain;
    const change = (accel / Math.abs(gain)) * seconds;
    const from = axis.wanted();
    return axis.send(Math.min(from + change, Math.max(from - change, aim)));
  }

  return {
    read: reader.read,
    steer(now) {
      const seconds = (now - last) / 1000;
      last = now;
      return {
        pan: units(pan, to.pan, now, seconds),
        tilt: units(tilt, to.tilt, now, seconds),
      };
    },
    health(now) {
      if (reader.silent(now)) return "silent";
      const slow = Math.max(Math.abs(pan.wanted()), Math.abs(tilt.wanted())) < APPROACH_SLOW_UNITS;
      if (away < APPROACH_DEGREES && moved < APPROACH_STILL_DEGREES && slow) return "arrived";
      if (now - closerAt < APPROACH_STALL_MS) return "following";
      return away < CLOSE_DEGREES ? "arrived" : "stuck";
    },
    gain() {
      if (!pan.known() && !tilt.known()) return null;
      // The two axes are much alike, so the one that has moved speaks for both
      return {
        pan: pan.known() ? pan.gain() : Math.abs(tilt.gain()),
        tilt: tilt.known() ? tilt.gain() : Math.abs(pan.gain()),
      };
    },
  };
}
