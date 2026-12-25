import { errorMessage } from "~/utils/errorMessage";
import { type GimbalAngle, readGimbalAngle, unwrapPan } from "~/utils/gimbalAngle";
import {
  comfortableSeconds,
  createApproach,
  createMoveController,
  ease,
  type MoveController,
  type MoveCurve,
  type MoveHealth,
  type MovePoint,
  movePath,
  previewSeconds,
  samePoint,
  shortestSeconds,
  USUAL_GAIN,
  zoomAt,
  zoomDiffers,
} from "~/utils/gimbalMove";
import type { ProtoObject } from "~/utils/lunaProto";
import { grabViewfinder } from "~/utils/viewfinderFrame";

export type MoveEnd = "a" | "b";

/** A point, with what it looked like when it was set. */
export type MarkedPoint = MovePoint & { picture?: string };

export type MoveState =
  | { at: "idle" }
  /** The camera is being asked where it points. */
  | { at: "asking"; end: MoveEnd }
  /** For a moment after a point was set. */
  | { at: "marked"; end: MoveEnd; again: boolean }
  /** A point was left as it was, which is no fault. */
  | { at: "unchanged"; reason: string }
  /** Turning to a point to look at it. */
  | { at: "looking"; end: MoveEnd }
  /** On the way to A, and learning how fast this gimbal turns. */
  | { at: "preparing"; recording: boolean }
  /** At A, waiting for the camera to confirm that it is recording. */
  | { at: "starting"; recording: true }
  | { at: "moving"; recording: boolean; since: number; ms: number; preview?: MoveEnd }
  | { at: "finishing"; recording: boolean }
  | { at: "done"; recorded: boolean }
  | { at: "stopped" }
  | { at: "failed"; reason: string };

export const MOVE_DEFAULT_SECONDS = 10;
export const MOVE_MAX_SECONDS = 60;

/** Kept still at both ends of a take, so there is a moment to cut on. */
export const MOVE_HOLD_MS = 1000;

const MARKED_MS = 2000;
/** A point is shown small, on a dense screen too. */
const PICTURE_EDGE = 240;

const POLL_MS = 60;
const POLLS_IN_FLIGHT = 4;

/** How far towards B the head goes to learn its speed, when going to A did not teach it. */
const PRACTICE_DEGREES = 6;
/** Less than this is a move of the zoom alone. */
const PRACTICE_MIN_DEGREES = 1;

const LOOK_POLL_MS = 100;
/** Turning less than this between two looks counts as standing still. */
const STILL_DEGREES = 0.15;
const STILL_LOOKS = 3;
const STILL_LIMIT_MS = 3000;
const BLIND_MS = 1500;

/** A little longer than the camera gets to confirm a start or a stop. */
const CAPTURE_LIMIT_MS = 8000;
const CAPTURE_POLL_MS = 300;

const ZOOM_WRITE_MS = 100;
const ZOOM_LIMIT_MS = 3000;

const NO_PICTURE = "The picture stopped, so the move stopped too.";
const NO_ANSWER = "The camera stopped saying where it points, so the move was stopped.";
const NOT_MOVING =
  "The gimbal did not move. It may be asleep or held in place. Steer it by hand once, then try again.";
const HELD =
  "The gimbal could not follow the move, so it was stopped. Check that nothing is in its way.";

/** Why a run ended before its time. A null reason means that somebody stopped it. */
class MoveEnded extends Error {
  constructor(readonly reason: string | null) {
    super(reason ?? "stopped");
  }
}

function createRun() {
  let reject!: (cause: MoveEnded) => void;
  const ended = new Promise<never>((_, no) => (reject = no));
  ended.catch(() => {});
  return {
    /** Ends it, whatever it is waiting for. */
    end: (reason: string | null) => reject(new MoveEnded(reason)),
    during: <T>(work: Promise<T>): Promise<T> => Promise.race([work, ended]),
  };
}
type Run = ReturnType<typeof createRun>;

/** One gimbal, so one move, however many components show it. */
let running: Run | null = null;
let users = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A camera move from A to B, for filming.
 *
 * The camera has no such thing. Told to go to an angle, it starts and stops as
 * it likes, so the glide itself is steered from here (see createMoveController).
 *
 * A and B are angles relative to the handle, so they hold for as long as the
 * camera stands where it is, and are forgotten with the connection.
 */
export function useGimbalMove() {
  const gimbal = useGimbal();
  const capture = useCameraCapture();
  const { settings, setZoom, nudgeZoom } = useCameraSettings();
  const { zoom, known: zoomKnown, pending: zoomPending } = useCameraZoom();
  const { epoch, onSessionChange } = useCameraSession();

  const a = useState<MarkedPoint | null>("gimbal-move-a", () => null);
  const b = useState<MarkedPoint | null>("gimbal-move-b", () => null);
  const chosen = useState<number>("gimbal-move-seconds", () => MOVE_DEFAULT_SECONDS);
  const curve = useState<MoveCurve>("gimbal-move-curve", () => "Smooth");
  const state = useState<MoveState>("gimbal-move-state", () => ({ at: "idle" }));
  /** The point the camera was last seen at, until something turns it away. */
  const reached = useState<MoveEnd | null>("gimbal-move-reached", () => null);
  /** Degrees per second for one joystick unit, once measured. */
  const gain = useState<GimbalAngle | null>("gimbal-move-gain", () => null);

  // Remember the last reported joystick setting across partial reads and panel remounts.
  const speed = useState<number | null>("gimbal-move-speed", () => null);
  const options = computed(() => settings.value.gimbal_options as ProtoObject | undefined);
  watch(
    () => options.value?.gimbal_rc_speed,
    (next) => {
      if (typeof next !== "number" || next === speed.value) return;
      speed.value = next;
      gain.value = null;
    },
    { immediate: true, flush: "sync" },
  );

  onSessionChange("gimbal-move", () => {
    running?.end(null);
    a.value = null;
    b.value = null;
    reached.value = null;
    gain.value = null;
    speed.value = null;
    state.value = { at: "idle" };
  });

  const active = computed(() =>
    ["looking", "preparing", "starting", "moving", "finishing"].includes(state.value.at),
  );
  const minimum = (from: GimbalAngle, to: GimbalAngle, shape: MoveCurve) =>
    Math.ceil(shortestSeconds(from, to, gain.value ?? USUAL_GAIN, shape));
  const shortest = computed(() =>
    a.value && b.value ? minimum(a.value, b.value, curve.value) : null,
  );
  const comfortable = computed(() =>
    a.value && b.value ? comfortableSeconds(a.value, b.value, curve.value) : null,
  );
  const longest = computed(() => Math.max(MOVE_MAX_SECONDS, shortest.value ?? 0));
  const seconds = computed({
    get: () => Math.max(chosen.value, shortest.value ?? 0),
    set: (next) => (chosen.value = next),
  });

  async function look(): Promise<GimbalAngle | null> {
    return readGimbalAngle().catch(() => null);
  }

  const turning = () => gimbal.vector.value.pan !== 0 || gimbal.vector.value.tilt !== 0;

  function steeredAway() {
    reached.value = null;
    if (state.value.at === "unchanged") state.value = { at: "idle" };
  }
  watch(
    [gimbal.vector, gimbal.owner, gimbal.acting],
    () => {
      if (gimbal.owner.value === "move") return;
      if (turning() || gimbal.acting.value || gimbal.owner.value !== "none") steeredAway();
    },
    { flush: "sync" },
  );
  watch(() => options.value?.gimbal_mode, steeredAway);

  /** Another zoom is another picture, even with the head at the point. */
  const here = computed(() => {
    const point = { a, b }[reached.value ?? "a"].value;
    if (!reached.value || !point) return null;
    const zoomed =
      point.zoom !== null && zoomKnown.value && Math.abs(point.zoom - zoom.value) >= 0.05;
    return zoomed ? null : reached.value;
  });

  function takePicture(): string | undefined {
    try {
      const image = grabViewfinder(PICTURE_EDGE);
      return image ? `data:${image.mimeType};base64,${image.data}` : undefined;
    } catch {
      return undefined;
    }
  }

  async function mark(end: MoveEnd) {
    if (active.value || state.value.at === "asking" || !gimbal.ready.value) return;
    const session = epoch.value;
    state.value = { at: "asking", end };
    const angle = (await look()) ?? (await look());
    if (epoch.value !== session || state.value.at !== "asking") return;
    const [mine, other] = end === "a" ? [a, b] : [b, a];
    const name = end.toUpperCase();
    const kept = `${name} was not ${mine.value ? "changed" : "set"}.`;
    if (!angle) {
      state.value = {
        at: "failed",
        reason: `${kept} The camera did not say where it points. Try again.`,
      };
      return;
    }
    const point = { ...angle, zoom: zoomKnown.value ? zoom.value : null };
    if (other.value && samePoint(point, other.value)) {
      const same = end === "a" ? "B" : "A";
      state.value = {
        at: "unchanged",
        reason: `${kept} It would be the same picture as ${same}, so aim somewhere else first.`,
      };
      return;
    }
    const marked: MoveState = { at: "marked", end, again: Boolean(mine.value) };
    mine.value = { ...point, picture: takePicture() };
    reached.value = turning() ? null : end;
    state.value = marked;
    setTimeout(() => {
      if (toRaw(state.value) === marked) state.value = { at: "idle" };
    }, MARKED_MS);
  }

  function clear(end: MoveEnd) {
    if (active.value || state.value.at === "asking") return;
    ({ a, b })[end].value = null;
    if (reached.value === end) reached.value = null;
    state.value = { at: "idle" };
  }

  function swap() {
    if (!a.value || !b.value || active.value || state.value.at === "asking") return;
    [a.value, b.value] = [b.value, a.value];
    if (reached.value) reached.value = reached.value === "a" ? "b" : "a";
    state.value = { at: "idle" };
  }

  /** Wait until the head stands still, and say where. */
  async function untilStill(run: Run): Promise<GimbalAngle> {
    const from = performance.now();
    let heard = from;
    let looks = 0;
    let last: GimbalAngle | null = null;
    while (performance.now() - from < STILL_LIMIT_MS) {
      await run.during(sleep(LOOK_POLL_MS));
      const now = await run.during(look());
      if (!now) {
        if (performance.now() - heard > BLIND_MS) throw new MoveEnded(NO_ANSWER);
        continue;
      }
      heard = performance.now();
      const moved = last
        ? Math.hypot(unwrapPan(now.pan) - unwrapPan(last.pan), now.tilt - last.tilt)
        : Infinity;
      last = now;
      looks = moved > STILL_DEGREES ? 0 : looks + 1;
      if (looks >= STILL_LOOKS) return now;
    }
    throw new MoveEnded("The gimbal did not come to rest. Try again.");
  }

  /** Give the motors to a controller. The readings run beside the loop and never hold it up. */
  async function steerWith(
    run: Run,
    controller: MoveController,
    held: string,
    onTick: (now: number) => void = () => {},
  ) {
    const initialSpeed = speed.value;
    let asking = 0;
    const polling = setInterval(() => {
      if (asking >= POLLS_IN_FLIGHT) return;
      const asked = performance.now();
      asking++;
      void look().then((angle) => {
        asking--;
        if (angle) controller.read(angle, asked, performance.now());
      });
    }, POLL_MS);
    try {
      const health = await run.during(
        new Promise<MoveHealth>((resolve) => {
          gimbal.drive((now) => {
            const health = controller.health(now);
            if (health === "following") {
              onTick(now);
              return controller.steer(now);
            }
            resolve(health);
            return null;
          });
        }),
      );
      if (health === "silent") throw new MoveEnded(NO_ANSWER);
      if (health === "stuck") {
        gain.value = null;
        throw new MoveEnded(held);
      }
      // A setting change during a move invalidates its measurement too.
      gain.value = speed.value === initialSpeed ? controller.gain() : null;
    } finally {
      clearInterval(polling);
      gimbal.release();
    }
  }

  /**
   * Turn to an angle and stand still there. The camera can do that by itself,
   * but it starts and stops with a jerk.
   */
  async function turnTo(run: Run, to: GimbalAngle): Promise<GimbalAngle> {
    const approach = createApproach({ to, gain: gain.value, startedAt: performance.now() });
    await steerWith(run, approach, NOT_MOVING);
    await run.during(gimbal.settled());
    return untilStill(run);
  }

  async function goTo(run: Run, point: MovePoint): Promise<GimbalAngle> {
    const zoomed = zoomTo(point);
    const angle = await turnTo(run, point);
    await run.during(Promise.race([zoomed, sleep(ZOOM_LIMIT_MS)]));
    return angle;
  }

  /**
   * Going to A shows how fast this gimbal turns. When the head was there
   * already, a short soft stretch of the move itself does. A move that starts
   * with the wrong speed has to catch up, and that shows on the recording.
   */
  async function practise(run: Run, from: GimbalAngle, to: GimbalAngle): Promise<GimbalAngle> {
    const { from: start, to: end } = movePath(from, to, 1);
    const way = Math.hypot(end.pan - start.pan, end.tilt - start.tilt);
    if (gain.value || way < PRACTICE_MIN_DEGREES) return from;
    const share = Math.min(1, PRACTICE_DEGREES / way);
    await turnTo(run, {
      pan: start.pan + (end.pan - start.pan) * share,
      tilt: start.tilt + (end.tilt - start.tilt) * share,
    });
    return turnTo(run, start);
  }

  async function zoomTo(point: MovePoint) {
    if (point.zoom === null) return;
    if (zoomKnown.value && Math.abs(zoom.value - point.zoom) < 0.01) return;
    await setZoom(point.zoom);
  }

  /** Zoom along with the move, unless somebody else takes hold of the zoom. */
  function zoomRamp(from: MovePoint, to: MovePoint) {
    let shown: number | null = null;
    let wroteAt = -Infinity;
    let writing = false;
    let mine = zoomDiffers(from, to);
    return {
      follow(now: number, progress: number) {
        if (!mine || writing || now - wroteAt < ZOOM_WRITE_MS) return;
        if (zoomPending.value !== shown) {
          mine = false;
          return;
        }
        const next = Math.round(zoomAt(from.zoom!, to.zoom!, progress) * 100) / 100;
        if (next === shown) return;
        shown = next;
        zoomPending.value = next;
        wroteAt = now;
        writing = true;
        void nudgeZoom(next).finally(() => (writing = false));
      },
      /** Let go of the zoom, and have the camera confirm where it ended up. */
      finish() {
        if (!mine || shown === null || zoomPending.value !== shown) return;
        zoomPending.value = null;
        void setZoom(shown);
      },
    };
  }

  /** Wait while the recording is in this phase. */
  async function whilePhase(phase: "starting" | "stopping") {
    const from = performance.now();
    while (capture.phase.value === phase && performance.now() - from < CAPTURE_LIMIT_MS) {
      await sleep(CAPTURE_POLL_MS);
      await capture.refreshStatus();
    }
  }

  /** Ends the recording of this take. Null when it ended as it should. */
  async function endRecording(): Promise<string | null> {
    await whilePhase("starting");
    await whilePhase("stopping");
    if (!capture.canStop.value) return null;
    const refused = await capture.stop();
    if (refused) return `The camera is still recording. ${refused}`;
    await whilePhase("stopping");
    return capture.canStop.value ? "The camera is still recording. Stop it yourself." : null;
  }

  /**
   * Hold the gimbal for as long as `work` takes. However it ends, the motors
   * stop first, and then the recording if this move started one.
   */
  async function perform(
    recording: boolean,
    work: (run: Run, take: { started: Promise<string | null> | null }) => Promise<MoveState>,
  ) {
    if (running) return;
    const run = createRun();
    running = run;
    reached.value = null;
    const session = epoch.value;
    const take: { started: Promise<string | null> | null } = { started: null };
    let end: MoveState;
    try {
      if (!(await gimbal.claim("move"))) {
        throw new MoveEnded(gimbal.error.value ?? "The gimbal is still in use.");
      }
      end = await run.during(work(run, take));
    } catch (cause) {
      const reason = cause instanceof MoveEnded ? cause.reason : errorMessage(cause, NOT_MOVING);
      end = reason === null ? { at: "stopped" } : { at: "failed", reason };
    }
    gimbal.release();
    if (epoch.value === session) state.value = { at: "finishing", recording };
    await gimbal.settled();
    gimbal.yieldOwner("move");
    if (epoch.value === session && take.started && (await take.started) === null) {
      const wrong = await endRecording();
      if (wrong) {
        const before = end.at === "failed" ? `${end.reason} ` : "";
        end = { at: "failed", reason: `${before}${wrong}` };
      }
    }
    if (running === run) running = null;
    if (epoch.value === session) state.value = end;
  }

  async function goLook(end: MoveEnd) {
    const point = end === "a" ? a.value : b.value;
    if (!point || active.value || !gimbal.ready.value) return;
    const other = end === "a" ? b.value : a.value;
    const shape = curve.value;
    const duration = seconds.value;
    state.value = { at: "looking", end };
    await perform(false, async (run) => {
      const angle = await run.during(look());
      if (!angle) throw new MoveEnded(NO_ANSWER);
      const from = { ...angle, zoom: zoomKnown.value ? zoom.value : null };
      const time = previewSeconds(from, point, other, duration, gain.value ?? USUAL_GAIN, shape);
      state.value = {
        at: "moving",
        recording: false,
        preview: end,
        since: Date.now(),
        ms: time * 1000,
      };
      await sweep(run, from, point, time, shape, false);
      reached.value = end;
      return { at: "idle" };
    });
  }

  async function start(recording: boolean) {
    const from = a.value;
    const to = b.value;
    if (!from || !to || active.value || !gimbal.ready.value) return;
    // While a recording cannot start, this only says why
    if (recording && !capture.canStart.value) {
      const reason = await capture.start();
      if (reason) state.value = { at: "failed", reason };
      return;
    }
    const time = seconds.value;
    const shape = curve.value;
    state.value = { at: "preparing", recording };
    await perform(recording, async (run, take) => {
      const at = await practise(run, await goTo(run, from), to);
      const needed = minimum(from, to, shape);
      if (needed > time) {
        throw new MoveEnded(
          `This gimbal needs at least ${needed} seconds for this move. The time is set to that now.`,
        );
      }

      if (recording) {
        state.value = { at: "starting", recording };
        take.started = capture.start();
        const refused = await run.during(take.started);
        if (refused) throw new MoveEnded(refused);
        await run.during(whilePhase("starting"));
        if (!capture.recording.value) {
          throw new MoveEnded(capture.error.value ?? "The camera did not start recording.");
        }
      }
      const hold = recording ? MOVE_HOLD_MS : 0;
      state.value = {
        at: "moving",
        recording,
        // Only the view compares this with its wall clock. Steering uses performance.now().
        since: Date.now(),
        ms: time * 1000 + hold * 2,
      };
      await run.during(sleep(hold));
      await sweep(run, { ...at, zoom: from.zoom }, to, time, shape, recording);
      await run.during(sleep(hold));
      reached.value = "b";
      return { at: "done", recorded: recording };
    });
  }

  async function sweep(
    run: Run,
    from: MovePoint,
    to: MovePoint,
    time: number,
    shape: MoveCurve,
    recording: boolean,
  ) {
    const ramp = zoomRamp(from, to);
    const began = performance.now();
    try {
      const controller = createMoveController({
        endZoom: to.zoom,
        path: movePath(from, to, time, shape),
        gain: gain.value ?? USUAL_GAIN,
        startedAt: began,
      });
      await steerWith(run, controller, HELD, (now) => {
        if (recording && ["idle", "stopping"].includes(capture.phase.value)) {
          run.end("The recording ended, so the move was stopped.");
        }
        ramp.follow(now, ease((now - began) / 1000 / time, shape).s);
      });
      ramp.follow(Infinity, 1);
    } finally {
      ramp.finish();
    }
  }

  /** Resolves once the motors have been told to stand still. */
  async function stop(): Promise<boolean> {
    running?.end(null);
    gimbal.release();
    await gimbal.settled();
    return true;
  }
  gimbal.registerOwner("move", stop);

  /** Put away how the last one went. */
  function dismiss() {
    if (!active.value && state.value.at !== "asking") state.value = { at: "idle" };
  }

  watch(
    gimbal.ready,
    (now) => {
      if (now) return;
      reached.value = null;
      running?.end(NO_PICTURE);
    },
    { flush: "sync" },
  );
  users++;
  onScopeDispose(() => {
    users--;
    if (users === 0) running?.end(gimbal.ready.value ? null : NO_PICTURE);
  });

  return {
    a: readonly(a),
    b: readonly(b),
    here,
    state: readonly(state),
    active,
    seconds,
    curve,
    shortest,
    comfortable,
    longest,
    zooms: computed(() => Boolean(a.value && b.value && zoomDiffers(a.value, b.value))),
    markA: () => mark("a"),
    markB: () => mark("b"),
    look: goLook,
    tryMove: () => start(false),
    recordMove: () => start(true),
    stop,
    dismiss,
    clear,
    swap,
  };
}
