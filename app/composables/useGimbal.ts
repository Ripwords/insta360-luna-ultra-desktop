import { errorMessage } from "~/utils/errorMessage";
import { GIMBAL_ACTION, sendGimbalAction, sendGimbalMove } from "~/utils/gimbal";

/**
 * The official app resends the joystick vector every 25–45 ms while a finger
 * is down; the camera treats it as a speed, not a target, and a vector that
 * stops arriving is not a stop. Matching that cadence is what makes the gimbal
 * glide instead of stutter.
 */
export const GIMBAL_TICK_MS = 40;

/** Zero vectors sent after a release, as the official app does, so one lost frame cannot leave it turning. */
export const GIMBAL_STOP_FRAMES = 4;

/**
 * Moves sent without a reply yet, before the loop waits for one. The official
 * app does not wait at all, and the camera normally answers within 50 ms, so
 * this only bites when replies go missing: a lost one must not freeze the
 * loop, which would leave the gimbal turning at its last speed.
 */
export const GIMBAL_MAX_IN_FLIGHT = 3;

/** One lost reply is noise; this long with no reply at all is a fault worth showing. */
export const GIMBAL_FAIL_MS = 1000;

/**
 * The loop is one per app, not one per caller: the stick and the arrow keys
 * each call useGimbal(), and two loops would double the traffic.
 */
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = 0;
let stopFrames = 0;
let lastAnswer = 0;

/** Asked for the next vector on every tick while a programmed move runs. */
let driver: GimbalDriver | null = null;

/** Called when the loop has sent its last zero vector. */
let waiting: Array<() => void> = [];

export interface GimbalVector {
  pan: number;
  tilt: number;
}

/** The vector for this tick of performance.now(), or null once the move is over. */
export type GimbalDriver = (now: number) => GimbalVector | null;

export type SteeringOwner = "none" | "manual" | "head" | "tracking" | "move";
type Holder = Exclude<SteeringOwner, "none">;
/** Those that go on by themselves, and so have to be told to stop. */
type SelfRunning = Exclude<Holder, "manual">;

/** How each owner is told to let go. False means it is still steering. */
const enders = new Map<SelfRunning, () => Promise<boolean>>();

/** Handovers run one after another, or two takers would both end the same owner. */
let handover: Promise<unknown> = Promise.resolve();

const STILL_ON: Record<Holder, string> = {
  manual: "The gimbal is still being steered by hand.",
  head: "Head control is still on, so nothing was changed. Turn it off and try again.",
  tracking: "Tracking is still on, so nothing was changed. Stop tracking and try again.",
  move: "Point-to-point is still running, so nothing was changed. Stop it and try again.",
};

const MODE_LOCK: Partial<Record<SteeringOwner, string>> = {
  head: "Turn off head control to change how the gimbal moves.",
  tracking: "Stop tracking to change how the gimbal moves.",
  move: "Stop point-to-point to change how the gimbal moves.",
};

/**
 * Gimbal control, shared by every input that drives it (the drag on the picture,
 * the arrow keys, and anything that follows).
 *
 * Inputs only ever set the vector they want. A single loop owns the wire: it
 * sends the latest vector on each tick without waiting for the reply to the
 * last one (up to GIMBAL_MAX_IN_FLIGHT unanswered), and finishes with a few
 * zero vectors once everyone has let go.
 *
 * The camera only acts on these while it is streaming its preview, so
 * `ready` follows the viewfinder and webcam mode rather than the connection.
 *
 * Hands, headphones, a programmed move and the camera's own tracking would fight over the motors,
 * so exactly one of them owns the gimbal. `claim()` ends the current owner
 * before the next one starts; an input that is refused must not steer.
 */
export function useGimbal() {
  const { isConnected } = useCamera();
  const { active: previewActive, stalled } = useLiveView();
  const { enabled: webcamOn } = useWebcam();

  const vector = useState<GimbalVector>("gimbal-vector", () => ({ pan: 0, tilt: 0 }));
  const error = useState<string | null>("gimbal-error", () => null);
  const owner = useState<SteeringOwner>("gimbal-owner", () => "none");
  /** Goes up whenever what is held down must be let go and pressed again to count. */
  const inputEpoch = useState<number>("gimbal-input-epoch", () => 0);
  /** A recenter or flip is on its way. */
  const acting = useState<boolean>("gimbal-acting", () => false);
  const ready = computed(
    () => isConnected.value && ((previewActive.value && !stalled.value) || Boolean(webcamOn.value)),
  );
  const modeLock = computed(() => MODE_LOCK[owner.value] ?? null);

  function report(cause: unknown) {
    // One message per gesture is enough; a failing link would otherwise
    // replace it 25 times a second.
    if (!error.value) error.value = errorMessage(cause, "The gimbal did not respond");
  }

  function tick() {
    if (driver && inFlight < GIMBAL_MAX_IN_FLIGHT) {
      const next = driver(performance.now());
      if (next) vector.value = next;
      else release();
    }
    const { pan, tilt } = vector.value;
    const moving = driver !== null || pan !== 0 || tilt !== 0;
    if (moving) {
      // The stop below always goes out; only moves wait for room
      if (inFlight >= GIMBAL_MAX_IN_FLIGHT) return;
      stopFrames = GIMBAL_STOP_FRAMES;
    } else {
      if (stopFrames <= 0) {
        if (timer) clearInterval(timer);
        timer = null;
        for (const done of waiting.splice(0)) done();
        return;
      }
      stopFrames--;
    }
    inFlight++;
    sendGimbalMove(pan, tilt)
      .then(
        () => {
          lastAnswer = performance.now();
        },
        (cause: unknown) => {
          if (performance.now() - lastAnswer >= GIMBAL_FAIL_MS) report(cause);
        },
      )
      .finally(() => {
        inFlight--;
      });
  }

  /** Ask for a speed on each axis, -100..100. Zero on both lets go. */
  function steer(pan: number, tilt: number) {
    if (!ready.value || acting.value) return;
    vector.value = { pan, tilt };
    if (pan !== 0 || tilt !== 0) error.value = null;
    run();
  }

  function run() {
    if (timer) return;
    stopFrames = GIMBAL_STOP_FRAMES;
    lastAnswer = performance.now();
    tick();
    timer = setInterval(tick, GIMBAL_TICK_MS);
  }

  /**
   * Hand the loop to a programmed move, which works out its vector at the moment
   * it is sent. Setting it from a timer of its own would send some twice and
   * drop others. Letting go, however it comes about, also ends this.
   */
  function drive(next: GimbalDriver) {
    if (!ready.value || acting.value || owner.value !== "move") return;
    error.value = null;
    driver = next;
    run();
  }

  function release() {
    driver = null;
    vector.value = { pan: 0, tilt: 0 };
  }

  function dropInputs() {
    release();
    inputEpoch.value++;
  }

  /** Resolves once the gimbal has been told to stand still. */
  const settled = () =>
    timer ? new Promise<void>((resolve) => waiting.push(resolve)) : Promise.resolve();

  function registerOwner(which: SelfRunning, end: () => Promise<boolean>) {
    enders.set(which, end);
  }

  async function take(next: Holder): Promise<boolean> {
    const current = owner.value;
    if (current === next) return true;
    if (current !== "none" && current !== "manual") {
      const ended = await (enders.get(current)?.() ?? true);
      if (!ended) {
        error.value = STILL_ON[current];
        return false;
      }
    }
    if (next !== "manual") {
      dropInputs();
      await settled();
    }
    owner.value = next;
    return true;
  }

  function claim(next: Holder): Promise<boolean> {
    const turn = handover.then(() => take(next));
    handover = turn.catch(() => {});
    return turn;
  }

  function yieldOwner(which: Holder) {
    if (owner.value === which) owner.value = "none";
  }

  /**
   * One at a time, and only once the gimbal stands still: a move still on the
   * wire would arrive after the action and argue with it.
   */
  async function act(action: number) {
    if (!ready.value || acting.value) return;
    acting.value = true;
    error.value = null;
    dropInputs();
    try {
      if (owner.value === "tracking" || owner.value === "move") {
        if (!(await claim("manual"))) return;
      }
      yieldOwner("manual");
      await settled();
      await sendGimbalAction(action);
    } catch (cause) {
      report(cause);
    } finally {
      acting.value = false;
    }
  }

  // Losing the preview mid-gesture must not leave a vector waiting to resume
  watch(ready, (now) => {
    if (now) return;
    dropInputs();
    yieldOwner("manual");
  });

  return {
    vector,
    ready,
    error,
    acting,
    owner: readonly(owner),
    inputEpoch: readonly(inputEpoch),
    modeLock,
    registerOwner,
    claim,
    yieldOwner,
    steer,
    drive,
    release,
    settled,
    recenter: () => act(GIMBAL_ACTION.RECENTER),
    flip: () => act(GIMBAL_ACTION.FLIP),
  };
}
