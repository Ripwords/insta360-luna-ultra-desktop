import type { CameraInfo, CameraStatus, MediaItem } from "~/types/media";
import { getCameraTransport, type CameraTransport } from "~/utils/transport";
import { runBeforeCameraTeardown } from "~/utils/cameraTeardown";
import { DEFAULT_CAMERA_ADDRESS, parseCameraAddress } from "~/utils/cameraAddress";
import { errorMessage } from "~/utils/errorMessage";
import { armCameraHealth, disarmCameraHealth } from "~/utils/cameraHealth";

const HOST_STORAGE_KEY = "luna-camera-host";

/** Reconnect backoff schedule; the last delay repeats until reconnected. */
const RETRY_DELAYS_MS = [1000, 2000, 5000, 10000, 15000];

/**
 * There is one camera session per app, while every component that shows camera
 * state calls useCamera(). So the timer, the listeners and the session counter
 * live here rather than in each call.
 */
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let networkWatcherInstalled = false;
let listening: { transport: CameraTransport; stop: Promise<() => void> } | null = null;
/** Goes up on every connect, drop and disconnect. An answer from before counts for nothing. */
let session = 0;
/** Goes up on every listing. The answer to an older one must not replace a newer one's. */
let listing = 0;
/** Goes up on every delete. A listing asked for before one may still name the deleted files. */
let deletions = 0;

function storedHost(): string {
  const stored = import.meta.client ? localStorage.getItem(HOST_STORAGE_KEY) : null;
  const result = parseCameraAddress(stored ?? "");
  return result.ok ? result.address : DEFAULT_CAMERA_ADDRESS;
}

export function useCamera() {
  const status = useState<CameraStatus>("camera-status", () => "disconnected");
  const info = useState<CameraInfo | null>("camera-info", () => null);
  const library = useState<MediaItem[]>("camera-library", () => []);
  const host = useState<string>("camera-host", storedHost);
  const error = useState<string | null>("camera-error", () => null);
  const loadingLibrary = useState<boolean>("camera-library-loading", () => false);
  /** True from a successful manual connect until a manual disconnect */
  const wantConnection = useState<boolean>("camera-want-connection", () => false);
  /** The connection was ended on purpose, so nothing may bring it back unasked. */
  const paused = useState<boolean>("camera-search-paused", () => false);
  /** The camera page is open and trying to find the camera, see useCameraSearch(). */
  const searching = useState<boolean>("camera-searching", () => false);
  const retryAttempt = useState<number>("camera-retry-attempt", () => 0);

  const isConnected = computed(() => status.value === "connected");
  const isBusy = computed(() => status.value === "connecting");
  /** An established session dropped and the app is getting it back on its own. */
  const reconnecting = computed(() => wantConnection.value && !isConnected.value);
  const available = computed(() => getCameraTransport().available);

  /**
   * Persisted, so a user on a non-default gateway does not retype it every
   * launch. Returns what is wrong with the address, or null once it is saved.
   */
  function setHost(input: string): string | null {
    const result = parseCameraAddress(input);
    if (!result.ok) return result.message;
    host.value = result.address;
    if (import.meta.client) localStorage.setItem(HOST_STORAGE_KEY, result.address);
    return null;
  }

  function clearRetryTimer() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  const isClosed = () => status.value === "disconnected";

  /** False when it was called off while the camera was still answering. */
  async function open(): Promise<boolean> {
    const mine = ++session;
    const transport = getCameraTransport();
    const address = host.value;
    status.value = "connecting";
    try {
      const next = await transport.connect(address);
      if (mine !== session) {
        // Nobody wants this connection any more, unless a newer one took over
        if (isClosed()) await transport.disconnect().catch(() => {});
        return false;
      }
      info.value = next;
    } catch (cause) {
      if (mine !== session) return false;
      status.value = "disconnected";
      info.value = null;
      throw cause;
    }
    status.value = "connected";
    error.value = null;
    // Auto-reconnect only after a session the user established succeeds
    wantConnection.value = true;
    retryAttempt.value = 0;
    armCameraHealth(
      () => void forceDisconnect(),
      () => transport.probe(address),
    );
    return true;
  }

  async function tryReconnect() {
    if (!wantConnection.value || isConnected.value || isBusy.value) return;
    try {
      if (await open()) await refreshLibrary();
    } catch {
      scheduleReconnect();
    }
  }

  function scheduleReconnect() {
    if (retryTimer || !wantConnection.value) return;
    const delay = RETRY_DELAYS_MS[Math.min(retryAttempt.value, RETRY_DELAYS_MS.length - 1)]!;
    retryAttempt.value += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void tryReconnect();
    }, delay);
  }

  /** Retry immediately when the OS reports the network came back (Wi-Fi rejoin, etc.). */
  function watchNetwork() {
    if (networkWatcherInstalled || !import.meta.client) return;
    networkWatcherInstalled = true;
    window.addEventListener("online", () => {
      if (!wantConnection.value || isConnected.value) return;
      clearRetryTimer();
      retryAttempt.value = 0;
      void tryReconnect();
    });
  }

  function onDropped() {
    // The user's own disconnect closes the socket too
    if (!isConnected.value || !wantConnection.value) return;
    closed();
    retryAttempt.value = 0;
    scheduleReconnect();
  }

  async function watchDisconnect() {
    const transport = getCameraTransport();
    if (listening?.transport !== transport) {
      void listening?.stop.then((stop) => stop()).catch(() => {});
      listening = { transport, stop: transport.onDisconnect(onDropped) };
    }
    try {
      await listening.stop;
    } catch (cause) {
      listening = null;
      throw cause;
    }
  }

  /** The files on the camera now. Null when the answer came too late to count. */
  async function readLibrary(): Promise<MediaItem[] | null> {
    const mine = session;
    const turn = ++listing;
    for (;;) {
      const before = deletions;
      const items = await getCameraTransport().listMedia(host.value);
      if (mine !== session || turn !== listing) return null;
      if (before === deletions) return items;
    }
  }

  /**
   * Take over a new listing. A file already in the library stays the same
   * object, with the size and dimensions that were learned after it was listed.
   */
  function adoptLibrary(items: MediaItem[]) {
    const known = new Map(library.value.map((item) => [item.id, item]));
    library.value = items.map((item) => {
      const old = known.get(item.id);
      if (!old) return item;
      return Object.assign(old, item, {
        size: item.size || old.size,
        width: item.width ?? old.width,
        height: item.height ?? old.height,
        panoramic: item.panoramic || old.panoramic,
      });
    });
  }

  /**
   * Bring the library up to date without showing it: no loading state, and a
   * failure changes nothing. True when the list is current.
   */
  async function syncLibrary(): Promise<boolean> {
    if (!isConnected.value || loadingLibrary.value) return false;
    const items = await readLibrary().catch(() => null);
    // An empty reply can also mean the camera had nothing to say
    if (!items || (items.length === 0 && library.value.length > 0)) return false;
    adoptLibrary(items);
    return true;
  }

  async function refreshLibrary() {
    if (!isConnected.value) return;
    const mine = session;
    loadingLibrary.value = true;
    error.value = null;
    try {
      const items = await readLibrary();
      if (items) adoptLibrary(items);
    } catch (e) {
      if (mine === session) error.value = errorMessage(e, "Failed to read the media library.");
    } finally {
      if (mine === session) loadingLibrary.value = false;
    }
  }

  async function connect() {
    if (isConnected.value || isBusy.value) return;
    error.value = null;
    if (!getCameraTransport().available) {
      error.value =
        "Camera control requires the desktop app. Run the packaged Luna Ultra app to connect.";
      return;
    }
    clearRetryTimer();
    paused.value = false;
    await attempt();
  }

  /** One unasked try. The last reason stays up, so the page doesn't flicker. */
  async function look() {
    if (isConnected.value || isBusy.value || wantConnection.value || paused.value) return;
    await attempt();
  }

  async function attempt() {
    try {
      status.value = "connecting";
      await watchDisconnect();
      watchNetwork();
      if (await open()) await refreshLibrary();
    } catch (e) {
      status.value = "disconnected";
      error.value = errorMessage(e, "Could not connect to the camera.");
      // A reconnect that was under way goes on after a failed manual try
      scheduleReconnect();
    }
  }

  /** The session is over, whoever ended it. */
  function closed() {
    session++;
    clearRetryTimer();
    // Not a silently unresponsive camera: a failure count left over from this
    // session must not end the next one.
    disarmCameraHealth();
    status.value = "disconnected";
    info.value = null;
    library.value = [];
    loadingLibrary.value = false;
  }

  /** Ends the session, or calls off a connection still being made. */
  async function disconnect() {
    clearRetryTimer();
    // Before the session goes: a STOP needs it to reach the camera.
    if (isConnected.value) await runBeforeCameraTeardown();
    wantConnection.value = false;
    paused.value = true;
    error.value = null;
    closed();
    await getCameraTransport()
      .disconnect()
      .catch(() => {});
  }

  /**
   * The camera stopped answering. Drop the session and leave it dropped:
   * clearing `wantConnection` keeps the backoff reconnect loop dormant so it
   * cannot immediately undo this. The user reconnects deliberately.
   */
  async function forceDisconnect() {
    await disconnect();
    error.value =
      "The camera stopped answering, so the app disconnected. Check that it is on and nearby, then connect again.";
  }

  /** Remove items locally after the camera confirms deletion. */
  function removeFromLibrary(cameraPaths: string[]) {
    deletions++;
    const removing = new Set(cameraPaths);
    library.value = library.value.filter((item) => !removing.has(item.cameraPath));
  }

  return {
    status,
    info,
    library,
    host: readonly(host),
    setHost,
    error,
    loadingLibrary,
    isConnected,
    isBusy,
    reconnecting,
    paused,
    searching,
    available,
    connect,
    look,
    disconnect,
    refreshLibrary,
    syncLibrary,
    removeFromLibrary,
  };
}
