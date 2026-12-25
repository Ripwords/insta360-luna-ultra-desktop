import { errorMessage } from "~/utils/errorMessage";
import { focusBox, focusOn } from "~/utils/focus";
import type { FrameBox, Point, Size } from "~/utils/frameRect";

/** How long the focus square stays on the picture. */
export const FOCUS_MARK_MS = 1200;

export interface FocusMark {
  box: FrameBox;
  state: "sending" | "sent" | "failed";
}

let fade: ReturnType<typeof setTimeout> | null = null;
let latest = 0;

/** Focus once on a spot in the picture, or on an area drawn over it. */
export function useTapFocus() {
  const { mode } = useCameraSettings();
  const mark = useState<FocusMark | null>("focus-mark", () => null);
  const error = useState<string | null>("focus-error", () => null);

  const focusAt = (tap: Point, frame: Size) => focusBoxed(focusBox(tap, frame));

  async function focusBoxed(box: FrameBox) {
    const turn = ++latest;
    if (fade) clearTimeout(fade);
    mark.value = { box, state: "sending" };
    error.value = null;
    let state: FocusMark["state"] = "sent";
    try {
      if (!(await focusOn(mode.value, box))) {
        state = "failed";
        if (turn === latest) error.value = "The camera did not accept the focus point.";
      }
    } catch (cause) {
      state = "failed";
      if (turn === latest) error.value = errorMessage(cause, "Could not focus there");
    }
    // A newer focus owns the square now
    if (turn !== latest) return;
    mark.value = { box, state };
    fade = setTimeout(() => (mark.value = null), FOCUS_MARK_MS);
  }

  /** Forget the square and whatever answer is still on its way. */
  function clear() {
    latest++;
    if (fade) clearTimeout(fade);
    mark.value = null;
    error.value = null;
  }

  return { mark, error, focusAt, focusBoxed, clear };
}
