import type { CameraEvent } from "~/utils/cameraEvents";
import { type CameraTransport, getCameraTransport } from "~/utils/transport";

type Handler = (event: CameraEvent) => void;

/** One subscription for the whole app, fanned out to whoever is listening. */
const handlers = new Set<Handler>();
let source: CameraTransport | null = null;
let unlisten: (() => void) | null = null;

async function subscribe() {
  const transport = getCameraTransport();
  if (source === transport) return;
  unlisten?.();
  unlisten = null;
  source = transport;
  const stop = await transport.onEvent((event) => {
    for (const handler of handlers) handler(event);
  });
  // The transport was swapped while this one was still subscribing
  if (source === transport) unlisten = stop;
  else stop();
}

/** Hear what the camera sends on its own, for as long as the caller is mounted. */
export function useCameraEvents(handler: Handler) {
  handlers.add(handler);
  void subscribe();
  onScopeDispose(() => handlers.delete(handler));
}
