import { type ControlAnswer, done, refused } from "~/utils/localControl";
import {
  GIMBAL_REACH,
  type GimbalAngle,
  readGimbalAngle,
  sendGimbalAngle,
  unwrapPan,
} from "~/utils/gimbalAngle";

export interface GimbalTarget {
  /** Degrees. Null leaves that axis where it is. */
  pan: number | null;
  tilt: number | null;
  /** Counted from where the gimbal points now, instead of from the handle. */
  relative: boolean;
}

const POLL_MS = 200;
const LIMIT_MS = 8000;
/** Standing still short of the target for this long means it is not going there. */
const STILL_MS = 1500;
const STILL_DEGREES = 0.2;
const NEAR_DEGREES = 2;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const tenth = (degrees: number) => Math.round(degrees * 10) / 10;

/** With pan on the unbroken line, so that positions can be compared. */
async function look(): Promise<GimbalAngle | null> {
  const angle = await readGimbalAngle().catch(() => null);
  return angle && { pan: unwrapPan(angle.pan), tilt: angle.tilt };
}

const apart = (a: GimbalAngle, b: GimbalAngle) =>
  Math.max(Math.abs(a.pan - b.pan), Math.abs(a.tilt - b.tilt));

const placed = ({ pan, tilt }: GimbalAngle) => ({ gimbalPan: tenth(pan), gimbalTilt: tenth(tilt) });

/** Where one axis should end up, or null when it cannot turn that far. */
function aim(
  asked: number | null,
  now: number,
  relative: boolean,
  [low, high]: readonly [number, number],
): number | null {
  // It may rest a touch past a stop, which is no reason to refuse the other axis
  if (asked === null) return Math.min(Math.max(now, low), high);
  const goal = relative ? now + asked : asked;
  return goal >= low && goal <= high ? goal : null;
}

/** One gimbal, so one trip at a time. */
let travelling = false;

/** Sends the gimbal to an angle and stays until it is there. */
export function useGimbalPointing() {
  const gimbal = useGimbal();

  const steered = () => gimbal.vector.value.pan !== 0 || gimbal.vector.value.tilt !== 0;

  function interrupted(): string | null {
    if (!gimbal.ready.value) return "The preview stopped while the gimbal was turning.";
    if (gimbal.acting.value || steered() || gimbal.owner.value !== "manual") {
      return "Someone else took over the gimbal while it was turning.";
    }
    return null;
  }

  async function travel(target: GimbalTarget): Promise<ControlAnswer> {
    const from = (await look()) ?? (await look());
    if (!from) {
      return refused("The camera did not say where the gimbal points, so it was not moved.");
    }
    const { relative } = target;
    const asked = target.pan === null || relative ? target.pan : unwrapPan(target.pan);
    const pan = aim(asked, from.pan, relative, GIMBAL_REACH.pan);
    const tilt = aim(target.tilt, from.tilt, relative, GIMBAL_REACH.tilt);
    if (pan === null || tilt === null) {
      const { pan: across, tilt: updown } = GIMBAL_REACH;
      return refused(
        `The gimbal cannot turn that far. Pan reaches from ${across[0]} to ${across[1]} degrees and tilt from ${updown[0]} to ${updown[1]}. It now points at pan ${tenth(from.pan)}, tilt ${tenth(from.tilt)}.`,
      );
    }
    const goal = { pan, tilt };
    const before = interrupted();
    if (before) return refused(before);
    await sendGimbalAngle(goal);

    const started = Date.now();
    let last = from;
    let stillSince = started;
    while (Date.now() - started < LIMIT_MS) {
      await sleep(POLL_MS);
      const reason = interrupted();
      if (reason) return refused(reason);
      const now = await look();
      if (!now) continue;
      if (apart(now, goal) <= NEAR_DEGREES) return done(placed(now));
      if (apart(now, last) > STILL_DEGREES) {
        last = now;
        stillSince = Date.now();
      } else if (Date.now() - stillSince > STILL_MS) {
        break;
      }
    }
    const { gimbalPan, gimbalTilt } = placed(last);
    return refused(
      `The gimbal did not get there. It was last seen at pan ${gimbalPan}, tilt ${gimbalTilt}. It may be asleep or held in place.`,
    );
  }

  async function pointAt(target: GimbalTarget): Promise<ControlAnswer> {
    if (travelling || steered()) return refused("The gimbal is already being moved.");
    travelling = true;
    try {
      if (!(await gimbal.claim("manual"))) {
        return refused(gimbal.error.value ?? "The gimbal is still in use.");
      }
      return await travel(target);
    } finally {
      travelling = false;
      // Someone steering by hand holds the same claim
      if (!steered()) gimbal.yieldOwner("manual");
    }
  }

  return { pointAt };
}
