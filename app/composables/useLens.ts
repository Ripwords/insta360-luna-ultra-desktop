import { decodeCameraNotification } from "~/utils/cameraEvents";
import { type LensChoice, lensInfo, lensScale, lensSummary } from "~/utils/lens";
import type { ProtoObject } from "~/utils/lunaProto";
import { readDeviceOption } from "~/utils/lunaSettings";

const STORAGE_KEY = "lens-choice";
const CHOICES: LensChoice[] = ["auto", "none", "tele"];

const storedChoice = (): LensChoice => {
  const stored = import.meta.client ? localStorage.getItem(STORAGE_KEY) : null;
  return CHOICES.find((choice) => choice === stored) ?? "auto";
};

/** The newest detection, so a slow answer cannot replace a later one. */
let latest = 0;

/** Which accessory is on the lens, and what it does to the zoom numbers. */
export function useLens() {
  const { epoch } = useCameraSession();
  const detected = useState<string | null>("lens-detected", () => null);
  const choice = useState<LensChoice>("lens-choice", storedChoice);
  const info = computed(() => lensInfo(detected.value));
  const scale = computed(() => lensScale(choice.value, detected.value));
  const summary = computed(() => lensSummary(choice.value, detected.value));

  function choose(next: LensChoice) {
    choice.value = next;
    localStorage.setItem(STORAGE_KEY, next);
  }

  async function detect() {
    const session = epoch.value;
    const mine = ++latest;
    const options = await readDeviceOption("LENS_ACCESSORIES_INFO").catch(() => null);
    if (epoch.value !== session || latest !== mine) return;
    const lens = options?.lens_accessories_info as ProtoObject | undefined;
    // The message without its field is the zero value: an accessory the
    // camera cannot name. No message at all is firmware without the option.
    detected.value = lens ? String(lens.lens_accessories_type ?? "LENS_UNKNOWN") : null;
  }

  return { detected, info, choice, scale, summary, choose, detect };
}

/** Reads the lens on connect and whenever the camera says it changed. Mounted once. */
export function useLensDetection() {
  const { isConnected } = useCamera();
  const { detected, detect } = useLens();
  useCameraEvents((event) => {
    if (event.kind !== "notification") return;
    if (decodeCameraNotification(event.code, Uint8Array.from(event.body))?.type === "lens") {
      void detect();
    }
  });
  watch(
    isConnected,
    (connected) => {
      if (connected) void detect();
      else detected.value = null;
    },
    { immediate: true },
  );
}
