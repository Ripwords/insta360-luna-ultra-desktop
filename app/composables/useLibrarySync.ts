import { getCameraTransport } from "~/utils/transport";

/** How long to leave the camera alone between two questions about its files. */
const CHECK_MS = 3000;

/**
 * Keeps the library up to date while the calling component is mounted, whoever
 * takes the pictures: this app, another one, or the button on the camera.
 *
 * A photo can be over before anyone sees the camera busy, so the number of
 * files is asked for as well. The list itself is only read when that number
 * changed or a capture just ended.
 */
export function useLibrarySync() {
  const { isConnected, library, loadingLibrary, syncLibrary } = useCamera();
  const { epoch, onSessionChange } = useCameraSession();
  const { listingsOwed, locked } = useCaptureState();
  // Watches what the camera is doing for as long as this is mounted
  useCameraCapture();

  /** The number of files when the list was last read. Null when that is not known. */
  const counted = useState<number | null>("camera-library-counted", () => null);
  onSessionChange("library-sync", () => (counted.value = null));

  let timer: ReturnType<typeof setTimeout> | null = null;
  let checking = false;
  let disposed = false;

  async function sync() {
    if (!isConnected.value || loadingLibrary.value || document.hidden) return;
    const owed = listingsOwed.value;
    // A recording that is still being written is not worth listing
    if (locked.value && owed === 0) return;

    const session = epoch.value;
    const total = await getCameraTransport()
      .countMedia()
      .catch(() => null);
    if (epoch.value !== session || disposed) return;
    // No files at all can also mean the camera had nothing to say
    const changed = total !== null && total !== counted.value;
    const believable = total !== 0 || library.value.length === 0;
    if (owed === 0 && !(changed && believable)) return;

    const current = await syncLibrary();
    if (epoch.value !== session) return;
    if (current && total !== null) counted.value = total;
    // Unless another capture ended in the meantime
    if (owed > 0 && listingsOwed.value === owed) listingsOwed.value = owed - 1;
  }

  async function check() {
    if (checking || disposed) return;
    checking = true;
    if (timer) clearTimeout(timer);
    await sync();
    checking = false;
    if (!disposed) timer = setTimeout(() => void check(), CHECK_MS);
  }

  watch(listingsOwed, (owed, before) => {
    if (owed > before) void check();
  });
  onMounted(() => void check());
  onScopeDispose(() => {
    disposed = true;
    if (timer) clearTimeout(timer);
  });
}
