import type { CameraInfo, LiveViewStats, MediaItem, WebcamStatus } from "#layer/types/media";
import type { CameraTransport } from "#layer/utils/transport";
import { buildMediaItems, entriesFromPaths } from "#layer/utils/lunaIndex";
import { createCommandChannel } from "./mockCommands";
import { FIXTURE_PATHS, FIXTURE_SIZES, fixtureUrl } from "./fixtures";
import { loopPreviewAt } from "./mockPreview";

const MOCK_WEBCAM: WebcamStatus = {
  state: "streaming",
  url: "http://127.0.0.1:49283/webcam.ts",
  codec: "H.265",
  width: 1280,
  height: 720,
  clients: 0,
  secondsSinceFrame: 0.1,
};

export interface MockState {
  /** Camera paths still "on" the camera; delete removes from here. */
  paths: string[];
  connected: boolean;
}

const INFO: CameraInfo = {
  host: "192.168.42.1",
  deviceName: "Luna Ultra (simulated)",
  serial: "DEMO-0000000",
  firmware: "1.0.238",
  ssid: "Luna Ultra.OSC",
};

/** Latency, so the UI's loading states are visible rather than instant. */
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createMockTransport(seed: Partial<MockState> = {}): CameraTransport {
  const state: MockState = {
    paths: seed.paths ?? [...FIXTURE_PATHS],
    connected: seed.connected ?? false,
  };
  const command = createCommandChannel();
  /** 0 while live view is stopped; the start time otherwise, so stats can be derived from elapsed wall-clock time. */
  let liveViewStartedAt = 0;

  return {
    get available() {
      return true;
    },

    async connect(): Promise<CameraInfo> {
      await delay(600);
      state.connected = true;
      return INFO;
    },

    async disconnect(): Promise<void> {
      state.connected = false;
    },

    async status(): Promise<CameraInfo | null> {
      return state.connected ? INFO : null;
    },

    async countMedia(): Promise<number> {
      return state.paths.length;
    },

    async listMedia(): Promise<MediaItem[]> {
      await delay(400);
      // Deliberately shallow-faked: produce paths and let the app's real
      // parser build the items, so the demo exercises lunaIndex for real.
      // entriesFromPaths always reports size 0 (it mirrors the firmware's
      // GET_FILE_LIST, which doesn't carry sizes either), so the real sizes
      // recorded alongside the generated fixtures are overlaid here before
      // buildMediaItems runs — otherwise every gallery entry reads "0 B".
      const entries = entriesFromPaths(state.paths, fixtureUrl).map((entry) => ({
        ...entry,
        size: FIXTURE_SIZES[entry.name] ?? entry.size,
      }));
      const items = buildMediaItems(entries);
      items.sort((a, b) => b.takenAt - a.takenAt);
      return items;
    },

    async deleteFiles(cameraPaths: string[]): Promise<void> {
      await delay(300);
      const removing = new Set(cameraPaths);
      state.paths = state.paths.filter((path) => !removing.has(path));
    },

    command,

    async liveViewStart(): Promise<{ url: string; port: number }> {
      await delay(500);
      liveViewStartedAt = Date.now();
      // A plain static file: LiveView.vue's annexb path fetches this with an
      // ordinary `fetch` and feeds the body to WebCodecs, so this is real
      // decoding, not a simulated readout.
      const url = fixtureUrl("liveview.264");
      loopPreviewAt(url);
      return { url, port: 0 };
    },

    async liveViewStop(): Promise<void> {
      liveViewStartedAt = 0;
    },

    async webcamStart(): Promise<WebcamStatus> {
      return MOCK_WEBCAM;
    },

    async webcamStop(): Promise<void> {},

    async webcamStatus(): Promise<WebcamStatus> {
      return MOCK_WEBCAM;
    },

    async liveViewStats(): Promise<LiveViewStats> {
      const seconds = liveViewStartedAt ? (Date.now() - liveViewStartedAt) / 1000 : 0;
      // Non-zero bytes matter: useLiveView surfaces an error if a stream
      // reports zero bytes after its first-byte timeout.
      return {
        bytes: Math.round(seconds * 240_000),
        frames: Math.round(seconds * 30),
        firstBytesHex: "00000001",
        seconds,
      };
    },

    async probeOscPreview(): Promise<string | null> {
      // Null forces the annexb path, which is what the fixture provides.
      return null;
    },

    fetch(url: string, init?: RequestInit): Promise<Response> {
      // Fixtures are ordinary static files; no health reporting is meaningful
      // for a mock, and the interface documents that implementations own it.
      return globalThis.fetch(url, init);
    },

    async probe(): Promise<boolean> {
      return state.connected;
    },

    async onDisconnect(): Promise<() => void> {
      return () => {};
    },

    async onEvent(): Promise<() => void> {
      return () => {};
    },
  };
}
