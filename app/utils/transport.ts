import type { CameraInfo, LiveViewStats, MediaItem, WebcamStatus } from "~/types/media";
import type { CameraEvent } from "~/utils/cameraEvents";
import { lunaClient } from "~/utils/lunaClient";

/**
 * Everything the UI needs from a camera. The desktop app supplies the real
 * TCP/HTTP client; the docs-site demo supplies an in-browser mock. Nothing in
 * `components/` or `composables/` may import a concrete client directly.
 */
export interface CameraTransport {
  readonly available: boolean;
  connect(host: string): Promise<CameraInfo>;
  disconnect(): Promise<void>;
  status(): Promise<CameraInfo | null>;
  listMedia(host: string): Promise<MediaItem[]>;
  /** How many files listMedia would find, for the price of one small question. */
  countMedia(): Promise<number>;
  deleteFiles(cameraPaths: string[]): Promise<void>;
  command(code: number, body: Uint8Array): Promise<Uint8Array>;
  liveViewStart(): Promise<{ url: string; port: number }>;
  liveViewStop(): Promise<void>;
  liveViewStats(): Promise<LiveViewStats>;
  webcamStart(): Promise<WebcamStatus>;
  webcamStop(): Promise<void>;
  webcamStatus(): Promise<WebcamStatus>;
  probeOscPreview(host: string): Promise<string | null>;
  /**
   * Implementations own health reporting for their own transport: nothing
   * outside a `fetch` implementation calls `reportCameraSuccess` or
   * `reportCameraFailure` on its behalf, so a mock that implements `fetch`
   * without reporting leaves the health watchdog armed but permanently deaf.
   */
  fetch(url: string, init?: RequestInit): Promise<Response>;
  probe(host: string): Promise<boolean>;
  onDisconnect(handler: () => void): Promise<() => void>;
  /** What the camera sends without being asked. Returns an unlisten function. */
  onEvent(handler: (event: CameraEvent) => void): Promise<() => void>;
  /**
   * A download just received bytes from the camera. Fire-and-forget: the
   * control-channel keepalive uses it to tell a camera busy serving a large
   * file from one that has gone. Optional for transports with no keepalive
   * (the docs-site mock).
   */
  noteTransferActivity?(): void;
}

/**
 * The real client is the default, so the desktop app behaves identically
 * whether or not anything ever calls `setCameraTransport`.
 *
 * This is process-global, not request-scoped: under SSR every concurrent
 * request reads and writes the same `current`. A consuming app that runs
 * `ssr: true` (unlike this desktop app, which is `ssr: false`) must install
 * its transport from a client-only plugin, never from server-side code —
 * otherwise one request's transport leaks into another's. Note that the
 * composables reading this store their own data in `useState`, which IS
 * request-scoped, so the two layers do not share the same lifetime.
 */
let current: CameraTransport = lunaClient;

export function setCameraTransport(transport: CameraTransport): void {
  current = transport;
}

/** Restore the real client. Used by tests; never called by app code. */
export function resetCameraTransport(): void {
  current = lunaClient;
}

export function getCameraTransport(): CameraTransport {
  return current;
}
