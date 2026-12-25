/** Long enough for an attempt to fail and the network to change in between. */
const SEARCH_EVERY_MS = 3000;

/**
 * Looks for the camera for as long as the calling component is mounted, so
 * joining its Wi-Fi is all it takes to connect. A deliberate disconnect pauses
 * the search, and a dropped session is left to the reconnect in useCamera.
 */
export function useCameraSearch() {
  const { isConnected, isBusy, reconnecting, available, paused, searching, look } = useCamera();
  const wanted = computed(
    () => available.value && !paused.value && !isConnected.value && !reconnecting.value,
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  let mounted = true;

  async function search() {
    clearTimeout(timer);
    if (!isBusy.value) await look();
    clearTimeout(timer);
    if (mounted && wanted.value) timer = setTimeout(() => void search(), SEARCH_EVERY_MS);
  }

  watch(
    wanted,
    (now) => {
      searching.value = now;
      if (now) void search();
      else clearTimeout(timer);
    },
    { immediate: true },
  );

  onScopeDispose(() => {
    mounted = false;
    clearTimeout(timer);
    searching.value = false;
  });
}
