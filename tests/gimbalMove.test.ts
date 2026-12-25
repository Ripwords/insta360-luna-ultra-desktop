import { describe, expect, it } from "vitest";
import type { GimbalAngle } from "~/utils/gimbalAngle";
import {
  comfortableSeconds,
  createApproach,
  createMoveController,
  ease,
  MOVE_CURVES,
  type MoveController,
  type MoveCurve,
  type MoveHealth,
  movePath,
  pathAt,
  previewSeconds,
  samePoint,
  shortestSeconds,
  zoomAt,
} from "~/utils/gimbalMove";
import { seededRandom, simulateGimbal } from "./helpers/simulatedGimbal";

const TICK = 40;
const USUAL: GimbalAngle = { pan: 0.6, tilt: 0.57 };
const SLOW: GimbalAngle = { pan: 0.0688, tilt: 0.0688 };

interface Run {
  curve?: MoveCurve;
  from?: GimbalAngle;
  to: GimbalAngle;
  seconds: number;
  gain: GimbalAngle;
  /** What the controller believes when it starts. */
  believed?: GimbalAngle;
  offset?: GimbalAngle;
  lag?: number;
  /** Share of the readings that never come back. */
  lost?: number;
  /** Share of the readings that take 180 ms instead of about 30. */
  late?: number;
  /** No reading comes back after this many milliseconds. */
  silentFrom?: number;
  /** The head is held still after this many milliseconds. */
  heldFrom?: number;
  releasedAt?: number;
  deadZone?: number;
  endZoom?: number;
}

function run(options: Run) {
  const from = options.from ?? { pan: 0, tilt: 0 };
  const { to, seconds, gain, offset = { pan: 0, tilt: 0 } } = options;
  const random = seededRandom(7);
  const start = { pan: from.pan + offset.pan, tilt: from.tilt + offset.tilt };
  const gimbal = simulateGimbal({
    gain,
    lag: options.lag,
    start,
    deadZone: options.deadZone,
    blocked: (ms) => ms >= (options.heldFrom ?? Infinity) && ms < (options.releasedAt ?? Infinity),
  });
  const path = movePath(from, to, seconds, options.curve);
  const controller = createMoveController({
    path,
    gain: options.believed ?? gain,
    startedAt: 0,
    endZoom: options.endZoom,
  });

  let replies: { sent: number; look: number; at: number; angle: GimbalAngle | null }[] = [];
  const speeds: { t: number; pan: number; wanted: number }[] = [];
  const units: GimbalAngle[] = [];
  let peakError = 0;
  let farthest = -Infinity;
  let health: MoveHealth = "following";
  let endedAt = 0;
  const direction = Math.sign(to.pan - from.pan) || 1;

  for (let now = 0; now < seconds * 1000 + 3000; now += 5) {
    if (now % 60 === 0 && random() >= (options.lost ?? 0) && now < (options.silentFrom ?? 1e9)) {
      const trip = random() < (options.late ?? 0) ? 180 : 20 + random() * 20;
      replies.push({ sent: now, look: now + trip / 2, at: now + trip, angle: null });
    }
    for (const reply of replies) {
      const noise = () => (random() - 0.5) * 0.04;
      // The camera looks at its own angle halfway through the round trip
      if (now >= reply.look)
        reply.angle ??= {
          pan: gimbal.angle.pan + noise(),
          tilt: gimbal.angle.tilt + noise(),
        };
      if (now >= reply.at && reply.angle) controller.read(reply.angle, reply.sent, now);
    }
    replies = replies.filter(({ at }) => at > now);
    if (now % TICK === 0) {
      health = controller.health(now);
      if (health !== "following") {
        endedAt = now;
        break;
      }
      const vector = controller.steer(now);
      units.push(vector);
      gimbal.command(vector.pan, vector.tilt);
    }
    gimbal.advance(5);
    const wanted = pathAt(path, now / 1000);
    peakError = Math.max(
      peakError,
      Math.hypot(gimbal.angle.pan - wanted.pan.at, gimbal.angle.tilt - wanted.tilt.at),
    );
    speeds.push({ t: now / 1000, pan: gimbal.rate.pan, wanted: wanted.pan.rate });
    farthest = Math.max(farthest, (gimbal.angle.pan - to.pan) * direction);
  }
  // Let the motors run down, as they do after the stop
  gimbal.command(0, 0);
  for (let i = 0; i < 200; i++) {
    gimbal.advance(5);
    farthest = Math.max(farthest, (gimbal.angle.pan - to.pan) * direction);
  }

  const off = speeds.map(({ pan, wanted }) => pan - wanted);
  return {
    health,
    seconds: endedAt / 1000,
    units,
    peakError,
    overshoot: farthest,
    endError: Math.hypot(gimbal.angle.pan - to.pan, gimbal.angle.tilt - to.tilt),
    speedRms: Math.sqrt(off.reduce((sum, x) => sum + x * x, 0) / off.length),
    speedPeak: Math.max(...off.map(Math.abs)),
    learned: controller.gain(),
  };
}

const curves = Object.keys(MOVE_CURVES) as MoveCurve[];

it("keeps the original 30% ramps and cruise as the default Smooth move", () => {
  for (const [time, s, v, a] of [
    [0.15, 9 / 224, 5 / 7, 50 / 7],
    [0.4, 5 / 14, 10 / 7, 0],
    [0.85, 1 - 9 / 224, 5 / 7, -50 / 7],
  ] as const) {
    expect(ease(time)).toEqual(ease(time, "Smooth"));
    expect(ease(time).s).toBeCloseTo(s, 12);
    expect(ease(time).v).toBeCloseTo(v, 12);
    expect(ease(time).a).toBeCloseTo(a, 12);
  }
});

it.each(curves)(
  "%s glides forward between rests with continuous speed and acceleration",
  (curve) => {
    const at = (u: number) => ease(u, curve);
    expect(at(0)).toEqual({ s: 0, v: 0, a: 0 });
    expect(at(1)).toEqual({ s: 1, v: 0, a: 0 });
    const h = 1e-6;
    for (let i = 0; i <= 200; i++) {
      const u = i / 200;
      const before = at(u - h);
      const after = at(u + h);
      const { v, a } = at(u);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeCloseTo((after.s - before.s) / (2 * h), 6);
      expect(a).toBeCloseTo((after.v - before.v) / (2 * h), 3);
      expect(before.a).toBeCloseTo(after.a, 2);
    }
  },
);

describe("the path", () => {
  it("goes the way the gimbal can turn, past the jump in the angles", () => {
    const path = movePath({ pan: 170, tilt: 0 }, { pan: -170, tilt: 10 }, 4);
    expect(pathAt(path, 0).pan.at).toBe(170);
    expect(pathAt(path, 2).pan.at).toBeCloseTo(180, 5);
    expect(pathAt(path, 4).pan.at).toBeCloseTo(190, 5);
    expect(pathAt(path, 9).pan).toMatchObject({ at: 190, rate: 0, accel: 0 });
  });

  it("zooms by the same ratio in equal steps", () => {
    expect(zoomAt(1, 4, 0)).toBe(1);
    expect(zoomAt(1, 4, 0.5)).toBeCloseTo(2, 6);
    expect(zoomAt(1, 4, 1)).toBeCloseTo(4, 6);
  });

  it("scales previews across the pan wrap and uses framing without a reference distance", () => {
    const a = { pan: 150, tilt: 0, zoom: 2 };
    const b = { pan: -170, tilt: 0, zoom: 2 };
    const mid = { ...a, pan: 170 };
    const time = (from: typeof a, other: typeof a | null) =>
      previewSeconds(from, b, other, 12, USUAL, "Steady");
    expect(time(mid, a)).toBe(6);
    expect(time({ ...b, pan: -171 }, a)).toBe(4);
    expect(time(a, null)).toBe(comfortableSeconds(a, b, "Steady"));
    expect(time(a, { ...b, zoom: 4 })).toBe(time(a, null));
    expect(time({ ...b, zoom: 4 }, { ...b, zoom: 4 })).toBe(12);
  });

  it("knows two points that are the same picture", () => {
    const a = { pan: 10, tilt: 5, zoom: 1 };
    expect(samePoint(a, { ...a, pan: 10.4 })).toBe(true);
    expect(samePoint(a, { ...a, pan: 12 })).toBe(false);
    expect(samePoint(a, { ...a, zoom: 2 })).toBe(false);
    expect(samePoint(a, { ...a, zoom: null })).toBe(true);
    expect(samePoint({ ...a, pan: 179.9 }, { ...a, pan: -179.9 })).toBe(true);
  });
});

describe("the shortest time", () => {
  it("guides by the narrower framing and the full distance across the pan wrap", () => {
    const a = { pan: 170, tilt: 0, zoom: 3 };
    const b = { pan: -170, tilt: 30, zoom: 1 };
    expect(comfortableSeconds(a, b)).toBe(11);
    expect(comfortableSeconds(b, a)).toBe(11);
    expect(comfortableSeconds(a, b, "Steady")).toBe(9);
    expect(comfortableSeconds(a, b, "Dramatic")).toBe(16);
    expect(comfortableSeconds({ ...a, zoom: null }, b)).toBeNull();
  });

  it("depends on how fast this gimbal turns", () => {
    const from = { pan: 0, tilt: 0 };
    expect(shortestSeconds(from, { pan: 5, tilt: 0 }, USUAL)).toBe(2);
    const usual = shortestSeconds(from, { pan: 150, tilt: 0 }, USUAL);
    const slow = shortestSeconds(from, { pan: 150, tilt: 0 }, SLOW);
    expect(usual).toBeGreaterThan(6);
    expect(usual).toBeLessThan(7);
    expect(slow).toBeGreaterThan(50);
    expect(slow).toBeLessThan(55);
  });

  it.each(curves)("%s stays within the planned stick budget and reaches B", (curve) => {
    for (const gain of [USUAL, SLOW]) {
      const from = { pan: 0, tilt: 0 };
      const to = { pan: 60, tilt: -30 };
      const seconds = shortestSeconds(from, to, gain, curve);
      const path = movePath(from, to, seconds, curve);
      for (let i = 0; i <= 200; i++) {
        const { pan, tilt } = pathAt(path, (i * seconds) / 200);
        expect(Math.abs((pan.rate + 0.23 * pan.accel) / gain.pan)).toBeLessThanOrEqual(60);
        expect(Math.abs((tilt.rate + 0.23 * tilt.accel) / gain.tilt)).toBeLessThanOrEqual(60);
      }
      const { peakError, endError, overshoot } = run({ to, seconds, gain, curve });
      expect(peakError).toBeLessThan(1);
      expect(overshoot).toBeLessThan(0.8);
      expect(endError).toBeLessThan(0.15);
    }
  });
});

/** Runs an approach against the simulated head, with late and noisy readings. */
function approach(options: {
  from: GimbalAngle;
  to: GimbalAngle;
  gain: GimbalAngle;
  believed?: GimbalAngle;
  held?: boolean;
  lag?: number;
}) {
  const { from, to, gain, held = false } = options;
  const random = seededRandom(11);
  const noise = () => (random() - 0.5) * 0.04;
  const gimbal = simulateGimbal({ gain, start: from, lag: options.lag });
  const controller: MoveController = createApproach({
    to,
    gain: options.believed ?? null,
    startedAt: 0,
  });
  const rates: GimbalAngle[] = [];
  let replies: { sent: number; look: number; at: number; angle?: GimbalAngle }[] = [];
  let step = 0;
  let last = { pan: 0, tilt: 0 };
  let past = 0;
  let health: MoveHealth = "following";
  let now = 0;
  const ask = (vector: GimbalAngle) => {
    step = Math.max(step, Math.abs(vector.pan - last.pan), Math.abs(vector.tilt - last.tilt));
    last = vector;
    gimbal.command(vector.pan, vector.tilt);
  };
  const turn = () => {
    if (!held) gimbal.advance(5);
    rates.push({ ...gimbal.rate });
    past = Math.max(past, (gimbal.angle.pan - to.pan) * Math.sign(to.pan - from.pan));
  };
  for (; now < 90_000 && health === "following"; now += 5) {
    if (now % 60 === 0) {
      const trip = 20 + random() * 20;
      replies.push({ sent: now, look: now + trip / 2, at: now + trip });
    }
    for (const reply of replies) {
      if (now >= reply.look)
        reply.angle ??= { pan: gimbal.angle.pan + noise(), tilt: gimbal.angle.tilt + noise() };
      if (now >= reply.at) controller.read(reply.angle!, reply.sent, now);
    }
    replies = replies.filter(({ at }) => at > now);
    if (now % TICK === 0) {
      health = controller.health(now);
      if (health === "following") ask(controller.steer(now));
    }
    turn();
  }
  ask({ pan: 0, tilt: 0 });
  for (let i = 0; i < 300; i++) turn();
  const jolt = Math.max(
    ...rates
      .slice(8)
      .map(({ pan, tilt }, i) => Math.hypot(pan - rates[i]!.pan, tilt - rates[i]!.tilt) / 0.04),
  );
  return {
    health,
    seconds: now / 1000,
    step,
    jolt,
    overshoot: past,
    endError: Math.hypot(gimbal.angle.pan - to.pan, gimbal.angle.tilt - to.tilt),
    learned: controller.gain(),
  };
}

describe.each([0.0688, 0.25, 0.6, 1.2])("going to a point at %s degrees per unit", (speed) => {
  const gain = { pan: speed, tilt: speed * 0.95 };
  const to = { pan: 0, tilt: 0 };
  const starts: [string, GimbalAngle][] = [
    ["from the point itself", { pan: 0.1, tilt: 0 }],
    ["from close by", { pan: 1.5, tilt: -0.5 }],
    ["from a little way off", { pan: -8, tilt: 3 }],
    ["from the other end", { pan: -40, tilt: 10 }],
    ["from far away", { pan: 130, tilt: -40 }],
  ];

  it.each(starts)("%s, softly and without knowing the speed", (_, from) => {
    for (const believed of [undefined, gain]) {
      const result = approach({ from, to, gain, believed });
      expect(result.health).toBe("arrived");
      expect(result.step).toBeLessThanOrEqual(3);
      expect(result.jolt).toBeLessThan(45);
      expect(result.endError).toBeLessThan(0.5);
      expect(result.overshoot).toBeLessThan(0.6);
    }
  });

  it("knows the speed once it has come some way", () => {
    const { learned } = approach({ from: { pan: -40, tilt: 10 }, to, gain });
    expect(learned!.pan / gain.pan).toBeGreaterThan(0.95);
    expect(learned!.pan / gain.pan).toBeLessThan(1.05);
  });

  it.each([0.15, 0.35])("copes with motors that lag by %s seconds", (lag) => {
    const result = approach({ from: { pan: -40, tilt: 10 }, to, gain, lag });
    expect(result.health).toBe("arrived");
    expect(result.endError).toBeLessThan(0.5);
    expect(result.overshoot).toBeLessThan(1);
  });
});

describe("going to a point", () => {
  const from = { pan: -20, tilt: 10 };
  const to = { pan: 0, tilt: 0 };

  it("does not call a speed known that it has not seen", () => {
    expect(approach({ from: to, to, gain: USUAL }).learned).toBeNull();
  });

  it("lets the axis that turned speak for the one that did not", () => {
    const { learned } = approach({ from: { pan: -20, tilt: 0 }, to, gain: SLOW });
    expect(learned!.tilt).toBeGreaterThan(0.06);
    expect(learned!.tilt).toBeLessThan(0.08);
  });

  it("finds out that an axis is wired the other way round", () => {
    const result = approach({ from, to, gain: { pan: 0.6, tilt: -0.6 } });
    expect(result.health).toBe("arrived");
    expect(result.endError).toBeLessThan(0.5);
    expect(result.learned!.tilt).toBeCloseTo(-0.6, 1);
  });

  it("gives up on a head that is held", () => {
    const result = approach({ from, to, gain: USUAL, held: true });
    expect(result.health).toBe("stuck");
    expect(result.seconds).toBeLessThan(3);
  });
});

describe.each([
  ["the usual gimbal", USUAL],
  ["one that is nine times slower", SLOW],
])("following the path on %s", (_, gain) => {
  const moves: [string, Run][] = [
    ["10 degrees in 30 seconds", { to: { pan: 10, tilt: 0 }, seconds: 30, gain }],
    ["45 degrees and a tilt in 12 seconds", { to: { pan: 45, tilt: -20 }, seconds: 12, gain }],
    ["30 degrees to the left in 10 seconds", { to: { pan: -30, tilt: 8 }, seconds: 10, gain }],
  ];
  it.each(moves)("%s", (_name, move) => {
    const result = run(move);
    expect(result.health).toBe("arrived");
    expect(result.endError).toBeLessThan(0.05);
    expect(result.peakError).toBeLessThan(0.1);
    expect(result.overshoot).toBeLessThan(0.05);
    expect(result.speedRms).toBeLessThan(0.05);
    expect(result.speedPeak).toBeLessThan(0.2);
    expect(result.seconds).toBeGreaterThanOrEqual(move.seconds);
    expect(result.seconds).toBeLessThan(move.seconds + 0.7);
  });

  it("copes with readings that are lost and late", () => {
    const move: Run = { to: { pan: 45, tilt: -20 }, seconds: 12, gain, lost: 0.25, late: 0.2 };
    const result = run(move);
    expect(result.health).toBe("arrived");
    expect(result.endError).toBeLessThan(0.1);
    expect(result.peakError).toBeLessThan(0.15);
    expect(result.speedRms).toBeLessThan(0.1);
  });

  it("takes up a start that is off the mark without swinging past", () => {
    const offset = { pan: -2, tilt: 1 };
    const result = run({ to: { pan: 30, tilt: 0 }, seconds: 10, gain, offset });
    expect(result.endError).toBeLessThan(0.1);
    expect(result.overshoot).toBeLessThan(0.1);
  });

  it.each([0.15, 0.35])("copes with motors that lag by %s seconds", (lag) => {
    const result = run({ to: { pan: 40, tilt: 0 }, seconds: 10, gain, lag });
    expect(result.endError).toBeLessThan(0.3);
    expect(result.peakError).toBeLessThan(1.2);
    expect(result.overshoot).toBeLessThan(0.3);
  });

  it("learns the speed while it moves when it was told a wrong one", () => {
    const believed = { pan: gain.pan * 1.5, tilt: gain.tilt * 1.5 };
    const result = run({ to: { pan: 45, tilt: -20 }, seconds: 12, gain, believed });
    expect(result.endError).toBeLessThan(0.3);
    expect(result.peakError).toBeLessThan(2);
    expect(result.learned!.pan / gain.pan).toBeGreaterThan(0.95);
    expect(result.learned!.pan / gain.pan).toBeLessThan(1.05);
  });

  it("follows an axis that is wired the other way round", () => {
    const turned = { pan: gain.pan, tilt: -gain.tilt };
    const result = run({ to: { pan: 30, tilt: 15 }, seconds: 10, gain: turned });
    expect(result.endError).toBeLessThan(0.25);
  });
});

describe("a speed that is nine times out", () => {
  it.each([
    ["too high", USUAL, SLOW],
    ["too low", SLOW, USUAL],
  ])("%s, it still ends at B", (_, believed, gain) => {
    const result = run({ to: { pan: 30, tilt: 0 }, seconds: 12, gain, believed });
    expect(result.health).toBe("arrived");
    expect(result.endError).toBeLessThan(0.5);
  });
});

describe("very slow moves", () => {
  it("spread the rounding evenly instead of stalling or stepping", () => {
    const { units, speedPeak } = run({ to: { pan: 10, tilt: 0 }, seconds: 30, gain: USUAL });
    const middle = units.slice(250, 500).map(({ pan }) => pan);
    expect(new Set(middle).size).toBeLessThanOrEqual(3);
    expect(Math.max(...middle)).toBeLessThanOrEqual(2);
    expect(speedPeak).toBeLessThan(0.15);
  });
});

describe("knowing when to give up", () => {
  it("rejects a short move that never got off the mark", () => {
    const result = run({ to: { pan: 4, tilt: 0 }, seconds: 5, gain: USUAL, heldFrom: 0 });
    expect(result.endError).toBe(4);
    expect(result.health).toBe("stuck");
  });

  it("checks the final framing on a slow head with a joystick dead zone", () => {
    const move = { to: { pan: 10, tilt: 0 }, seconds: 30, gain: USUAL, deadZone: 2 };
    expect(run(move).health).toBe("arrived");
    expect(run({ ...move, deadZone: 5 }).health).toBe("stuck");
    expect(run({ ...move, endZoom: 15 }).health).toBe("stuck");
    expect(run({ ...move, deadZone: 0, endZoom: 15 }).health).toBe("arrived");
  });

  it("builds correction gently when a blocked head breaks free", () => {
    const result = run({
      to: { pan: 4, tilt: 0 },
      seconds: 5,
      gain: USUAL,
      heldFrom: 0,
      releasedAt: 4000,
    });
    const pan = result.units.map((unit) => Math.abs(unit.pan));
    // Two units per tick plus rounding on this nearly stationary path.
    expect(Math.max(...pan.slice(1).map((value, i) => value - pan[i]!))).toBeLessThanOrEqual(3);
    expect(Math.max(...pan)).toBeLessThan(20);
  });

  it("stops within half a second when the readings end", () => {
    const result = run({
      to: { pan: 30, tilt: 0 },
      seconds: 10,
      gain: USUAL,
      silentFrom: 3000,
    });
    expect(result.health).toBe("silent");
    expect(result.seconds).toBeLessThan(3.5);
  });

  it("notices a head that does not follow", () => {
    const result = run({ to: { pan: 60, tilt: 0 }, seconds: 8, gain: USUAL, heldFrom: 2000 });
    expect(result.health).toBe("stuck");
    expect(result.seconds).toBeLessThan(4);
  });
});
