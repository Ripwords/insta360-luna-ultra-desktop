import type { Update } from "@tauri-apps/plugin-updater";
import { ConfirmModal } from "#components";
import { errorMessage as messageOf } from "~/utils/errorMessage";
import { isTauri } from "~/utils/saveFile";

export type UpdaterPhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "error"
  | "uptodate";

/** What went wrong decides what "Try again" does. */
type UpdaterStep = "check" | "install" | "restart";

/** Without internet the request can otherwise hang for minutes. */
const CHECK_TIMEOUT_MS = 20_000;

// Shared by every caller, so an update found in Settings installs from the
// sidebar and the reverse.
let pending: Update | null = null;
/** The update whose file is already here, so a postponed restart needs no second download. */
let downloaded: Update | null = null;
let checkInFlight: Promise<void> | null = null;
/** Someone is waiting for the answer of the check in flight. */
let asked = false;
let installing = false;

/**
 * Wraps the Tauri updater plugin. In a browser (no desktop runtime) every
 * action is a no-op so the UI can render identically everywhere.
 */
export function useUpdater() {
  const phase = useState<UpdaterPhase>("updater-phase", () => "idle");
  const version = useState<string | null>("updater-version", () => null);
  /** Percent, or null while the size is unknown. */
  const progress = useState<number | null>("updater-progress", () => null);
  /** The technical cause, for the details only. */
  const errorMessage = useState<string | null>("updater-error", () => null);
  const failedStep = useState<UpdaterStep | null>("updater-failed-step", () => null);
  /** "Later" hides the sidebar banner. Settings keeps offering the update. */
  const dismissed = useState<boolean>("updater-dismissed", () => false);

  const { isConnected } = useCamera();
  const { active: activeDownloads } = useDownloads();
  const { enabled: webcamOn } = useWebcam();
  const overlay = useOverlay();

  const available = computed(() => isTauri());

  const problem = computed(() => {
    if (phase.value !== "error") return null;
    if (failedStep.value === "restart") {
      return {
        title: "The update is installed, but the app could not restart.",
        help: "Quit the app and open it again.",
      };
    }
    return {
      title:
        failedStep.value === "install"
          ? `Version ${version.value} could not be installed.`
          : "Could not check for updates.",
      help: isConnected.value
        ? "The camera's Wi-Fi usually has no internet. Join a network that does, then try again."
        : "Check your internet connection, then try again.",
    };
  });

  function fail(step: UpdaterStep, cause: unknown) {
    failedStep.value = step;
    errorMessage.value = messageOf(cause, "Unknown error");
    phase.value = "error";
  }

  /** An install under way, finished or failed is not a check's to overwrite. */
  function installOwnsPhase() {
    return (
      installing ||
      phase.value === "downloading" ||
      phase.value === "ready" ||
      (phase.value === "error" && failedStep.value !== "check")
    );
  }

  async function runCheck() {
    try {
      const { check: checkUpdate } = await import("@tauri-apps/plugin-updater");
      const found = await checkUpdate({ timeout: CHECK_TIMEOUT_MS });
      if (installOwnsPhase()) return;
      if (found) {
        pending = found;
        version.value = found.version;
        dismissed.value = false;
        phase.value = "available";
      } else if (asked) {
        phase.value = "uptodate";
      }
    } catch (cause) {
      // Offline or no release yet: only worth saying to someone who asked.
      if (asked && !installOwnsPhase()) fail("check", cause);
      if (import.meta.dev) console.warn("[updater] check failed:", cause);
    }
  }

  /** A silent check only ever speaks up when it finds an update. */
  async function check(silent = false) {
    if (!isTauri() || installOwnsPhase()) return;
    if (!silent) {
      asked = true;
      phase.value = "checking";
    }
    checkInFlight ??= runCheck().finally(() => {
      checkInFlight = null;
      asked = false;
    });
    await checkInFlight;
  }

  /** What a restart would cut off, or null when nothing is going on. */
  function interrupted(): string | null {
    const files = activeDownloads.value.length;
    const parts = [
      files > 0 &&
        `${files === 1 ? "1 file is" : `${files} files are`} still downloading and would have to be downloaded again.`,
      webcamOn.value && "Webcam mode is on, and other apps would lose the picture.",
    ].filter((part) => part !== false);
    return parts.length > 0 ? parts.join(" ") : null;
  }

  async function confirmRestart(description: string): Promise<boolean> {
    const modal = overlay.create(ConfirmModal, { destroyOnClose: true });
    const confirmed = await modal.open({
      title: "Install the update and restart?",
      description,
      confirmLabel: "Install and restart",
      confirmColor: "primary",
    }).result;
    return confirmed === true;
  }

  async function restart() {
    phase.value = "ready";
    try {
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (cause) {
      fail("restart", cause);
    }
  }

  async function install() {
    const update = pending;
    if (!update || installing || phase.value === "ready") return;
    installing = true;
    let agreed = false;
    const mayRestart = async () => {
      const work = interrupted();
      if (work && !agreed) agreed = await confirmRestart(work);
      return !work || agreed;
    };
    try {
      if (!(await mayRestart())) return;
      if (downloaded !== update) {
        phase.value = "downloading";
        progress.value = null;
        let received = 0;
        let total = 0;
        await update.download((event) => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          else if (event.event === "Progress") {
            received += event.data.chunkLength;
            if (total > 0) progress.value = Math.min(100, Math.round((received / total) * 100));
          }
        });
        downloaded = update;
        // The user may have started something during the download
        if (!(await mayRestart())) {
          phase.value = "available";
          return;
        }
      }
      phase.value = "ready";
      downloaded = null;
      await update.install();
      await restart();
    } catch (cause) {
      fail("install", cause);
    } finally {
      installing = false;
    }
  }

  function retry() {
    if (phase.value !== "error") return;
    if (failedStep.value === "restart") return restart();
    return failedStep.value === "install" ? install() : check();
  }

  function dismiss() {
    dismissed.value = true;
  }

  return {
    phase,
    version,
    progress,
    errorMessage,
    failedStep,
    dismissed,
    problem,
    available,
    check,
    install,
    retry,
    dismiss,
  };
}
