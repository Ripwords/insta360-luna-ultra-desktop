import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

describe("useLiveView", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNuxtState(["camera-host"], { reset: true });
  });

  afterEach(() => {
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("prefers an OSC MJPEG preview when the camera offers one", async () => {
    const transport = makeFakeTransport({
      probeOscPreview: vi.fn(async () => "http://cam/osc/commands/execute"),
    });
    setCameraTransport(transport);

    const { camera, live } = await mountComposable(() => ({
      camera: useCamera(),
      live: useLiveView(),
    }));
    await camera.connect();
    await live.start();

    expect(live.transport.value).toBe("mjpeg");
    expect(live.streamUrl.value).toBe("http://cam/osc/commands/execute");
    expect(transport.liveViewStart).not.toHaveBeenCalled();
  });

  it("falls back to the control-session annexb stream", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);

    const { camera, live } = await mountComposable(() => ({
      camera: useCamera(),
      live: useLiveView(),
    }));
    await camera.connect();
    await live.start();

    expect(live.transport.value).toBe("annexb");
    expect(live.streamUrl.value).toBe("http://127.0.0.1:9000/live");
  });

  it("refuses to start when the camera is not connected", async () => {
    setCameraTransport(makeFakeTransport());

    const live = await mountComposable(() => useLiveView());
    await live.start();

    expect(live.active.value).toBe(false);
    expect(live.error.value).toBe("Connect to the camera first.");
  });

  it("stops through the transport and clears the stream", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);

    const { camera, live } = await mountComposable(() => ({
      camera: useCamera(),
      live: useLiveView(),
    }));
    await camera.connect();
    await live.start();
    await live.stop();

    expect(transport.liveViewStop).toHaveBeenCalled();
    expect(live.active.value).toBe(false);
    expect(live.streamUrl.value).toBeNull();
  });

  describe("once it is asked for", () => {
    async function connected(overrides: Parameters<typeof makeFakeTransport>[0] = {}) {
      const transport = makeFakeTransport(overrides);
      setCameraTransport(transport);
      const app = await mountComposable(() => ({ camera: useCamera(), live: useLiveView() }));
      await app.camera.connect();
      return { transport, live: app.live };
    }

    it("does not come back on when it was stopped while starting", async () => {
      let answer: (info: { url: string; port: number }) => void = () => {};
      const { transport, live } = await connected({
        liveViewStart: vi.fn(
          () => new Promise<{ url: string; port: number }>((resolve) => (answer = resolve)),
        ),
      });
      const starting = live.start();
      await vi.waitFor(() => expect(transport.liveViewStart).toHaveBeenCalled());
      await live.stop();
      expect(live.starting.value).toBe(false);
      vi.mocked(transport.liveViewStop).mockClear();
      answer({ url: "http://127.0.0.1:9000/live", port: 9000 });
      await starting;

      expect(live.active.value).toBe(false);
      expect(live.streamUrl.value).toBeNull();
      expect(transport.liveViewStop).toHaveBeenCalled();
    });

    it("has a frame only once one was drawn, and loses it when the stream stalls", async () => {
      const { live } = await connected();
      await live.start();
      expect(live.hasFrame.value).toBe(false);
      live.frameDrawn();
      expect(live.hasFrame.value).toBe(true);

      live.stall("The preview stopped.");
      expect(live.stalled.value).toBe(true);
      expect(live.hasFrame.value).toBe(false);
      expect(live.error.value).toBe("The preview stopped.");
    });

    it("starts afresh on retry", async () => {
      const { transport, live } = await connected();
      await live.start();
      live.stall("The preview stopped.");
      await live.retry();
      expect(transport.liveViewStart).toHaveBeenCalledTimes(2);
      expect(live.stalled.value).toBe(false);
      expect(live.error.value).toBeNull();
      expect(live.active.value).toBe(true);
    });

    it("ignores a stall reported after it was stopped", async () => {
      const { live } = await connected();
      await live.start();
      await live.stop();
      live.stall("The preview stopped.");
      expect(live.stalled.value).toBe(false);
      expect(live.error.value).toBeNull();
    });

    it("stalls when the camera sends nothing, but not on behalf of an older attempt", async () => {
      vi.useFakeTimers();
      try {
        const { transport, live } = await connected({
          liveViewStats: vi.fn(async () => ({
            bytes: 0,
            frames: 0,
            firstBytesHex: "",
            seconds: 0,
          })),
        });
        await live.start();
        await vi.advanceTimersByTimeAsync(4000);
        await live.retry();
        await vi.advanceTimersByTimeAsync(4000);
        expect(live.stalled.value).toBe(false);
        expect(transport.liveViewStats).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2500);
        expect(live.stalled.value).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
