import { type Guide, isGuide, SPIRAL_CORNERS } from "~/utils/guides";

const STORAGE_KEY = "luna-guide-v1";

interface GuideState {
  guide: Guide;
  /** Which corner the spiral opens from. */
  turn: number;
}

function readStored(): GuideState {
  let stored: Partial<Record<keyof GuideState, unknown>> | null = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    // Not ours to read, so start afresh
  }
  const turn = Number(stored?.turn);
  return {
    guide: isGuide(stored?.guide) ? stored.guide : "off",
    turn: Number.isInteger(turn) && turn >= 0 && turn < SPIRAL_CORNERS ? turn : 0,
  };
}

/** The composition grid over the preview. It is never part of a photo or video. */
export function useGuides() {
  const state = useState<GuideState>("camera-guide", readStored);

  function save(change: Partial<GuideState>) {
    state.value = { ...state.value, ...change };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.value));
  }

  return {
    guide: computed(() => state.value.guide),
    turn: computed(() => state.value.turn),
    choose: (guide: Guide) => save({ guide }),
    turnSpiral: () => save({ turn: (state.value.turn + 1) % SPIRAL_CORNERS }),
  };
}
