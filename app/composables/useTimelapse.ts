import { fieldLabel, messageFor } from "~/utils/cameraLabels";
import { readTimelapseInterval, writeTimelapseInterval } from "~/utils/lunaCapture";

export const TIMELAPSE_INTERVAL_FIELD = "timelapse_interval";

/** The newest interval write, and what the camera last confirmed before it. */
let turn = 0;
let confirmed: number | null = null;

/**
 * The time between timelapse frames. The camera keeps it apart from the other
 * settings, behind its own pair of commands, but reports like them: what is
 * shown after a write is what the camera reads back.
 */
export function useTimelapse() {
  const { epoch } = useCameraSession();
  const { locked, lockReason } = useCaptureState();
  const { error, isSaving, setPending, setStatus } = useFieldWrites();
  const interval = useState<number | null>("timelapse-interval", () => null);

  async function loadInterval() {
    const session = epoch.value;
    const since = turn;
    const read = await readTimelapseInterval().catch(() => null);
    if (epoch.value === session && turn === since) interval.value = read;
  }

  async function setInterval(ms: number) {
    const field = TIMELAPSE_INTERVAL_FIELD;
    if (locked.value) {
      error.value = `${lockReason.value} ${fieldLabel(field)} cannot change until then.`;
      return;
    }
    const session = epoch.value;
    if (!isSaving(field)) confirmed = interval.value;
    const mine = ++turn;
    const owns = () => turn === mine && epoch.value === session;
    interval.value = ms;
    error.value = null;
    setStatus(field, null);
    setPending(field, "writing");
    try {
      await writeTimelapseInterval(ms);
      const actual = await readTimelapseInterval();
      if (epoch.value !== session) return;
      if (actual !== null) confirmed = actual;
      if (!owns()) return;
      if (actual === null) return setStatus(field, { outcome: "assumed" });
      interval.value = actual;
      setStatus(
        field,
        actual === ms ? { outcome: "applied" } : { outcome: "differs", actual: String(actual) },
      );
    } catch {
      if (!owns()) return;
      interval.value = confirmed;
      error.value = messageFor(field, "rejected");
      setStatus(field, { outcome: "rejected" });
    } finally {
      if (owns()) setPending(field, null);
    }
  }

  return { interval, loadInterval, setInterval };
}
