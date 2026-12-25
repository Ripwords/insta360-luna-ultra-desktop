import type { LiveViewStats } from "~/types/media";
import { errorMessage } from "~/utils/errorMessage";
import { getCameraTransport } from "~/utils/transport";

export type LiveTransport = "mjpeg" | "annexb";

/** How long to wait for any video byte before calling the attempt failed. */
const FIRST_BYTE_TIMEOUT_MS = 6000;

/** Which attempt is the current one. Whatever an older one still delivers is ignored. */
let run = 0;

export function useLiveView() {
  const { host, isConnected } = useCamera();

  const active = useState<boolean>("liveview-active", () => false);
  const starting = useState<boolean>("liveview-starting", () => false);
  /** The stream broke off. `error` says why, and `retry()` starts it again. */
  const stalled = useState<boolean>("liveview-stalled", () => false);
  /** A picture is on screen, so a point on it means something. */
  const hasFrame = useState<boolean>("liveview-has-frame", () => false);
  const transport = useState<LiveTransport | null>("liveview-transport", () => null);
  const streamUrl = useState<string | null>("liveview-url", () => null);
  const error = useState<string | null>("liveview-error", () => null);
  const diagnostics = useState<string[]>("liveview-diagnostics", () => []);

  const note = (line: string) => {
    diagnostics.value = [...diagnostics.value, line];
  };

  async function start() {
    if (starting.value || active.value) return;
    if (!isConnected.value) {
      error.value = "Connect to the camera first.";
      return;
    }
    const mine = ++run;
    const stale = () => run !== mine;
    starting.value = true;
    error.value = null;
    diagnostics.value = [];

    try {
      const osc = await getCameraTransport().probeOscPreview(host.value);
      if (stale()) return;
      if (osc) {
        note("OSC MJPEG preview available; using it.");
        transport.value = "mjpeg";
        streamUrl.value = osc;
        active.value = true;
        return;
      }
      note("No OSC MJPEG preview; falling back to the control-session stream.");

      const info = await getCameraTransport().liveViewStart();
      if (stale()) {
        if (!starting.value && !active.value) await release();
        return;
      }
      note(`Camera accepted START_LIVE_STREAM. Serving on port ${info.port}.`);
      transport.value = "annexb";
      streamUrl.value = info.url;
      active.value = true;

      // If nothing arrives, say so rather than showing an empty canvas
      setTimeout(async () => {
        if (stale() || hasFrame.value) return;
        const stats = await getCameraTransport()
          .liveViewStats()
          .catch(() => null);
        if (stale() || stats?.bytes !== 0) return;
        note("0 bytes received. The stream may use a frame type we do not yet recognise.");
        stall("The camera started the preview but sent no picture.");
      }, FIRST_BYTE_TIMEOUT_MS);
    } catch (cause) {
      if (stale()) return;
      const message = errorMessage(cause, "The preview did not start.");
      note(`Failed: ${message}`);
      await stop();
      error.value = message;
    } finally {
      if (!stale()) starting.value = false;
    }
  }

  const release = () =>
    getCameraTransport()
      .liveViewStop()
      .catch(() => {});

  /** Also calls off a start that is still waiting for the camera. */
  async function stop() {
    run++;
    starting.value = false;
    active.value = false;
    stalled.value = false;
    hasFrame.value = false;
    transport.value = null;
    streamUrl.value = null;
    error.value = null;
    await release();
  }

  async function retry() {
    await stop();
    await start();
  }

  function stall(message: string) {
    if (!active.value) return;
    stalled.value = true;
    hasFrame.value = false;
    error.value = message;
    note(message);
  }

  function frameDrawn() {
    if (active.value && !stalled.value && !hasFrame.value) hasFrame.value = true;
  }

  async function refreshStats(): Promise<LiveViewStats | null> {
    if (!active.value) return null;
    return getCameraTransport()
      .liveViewStats()
      .catch(() => null);
  }

  return {
    active,
    starting,
    stalled,
    hasFrame,
    transport,
    streamUrl,
    error,
    diagnostics,
    note,
    start,
    stop,
    retry,
    stall,
    frameDrawn,
    refreshStats,
  };
}
