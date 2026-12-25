import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { makeMediaItem } from "../helpers/media";
import { mountComposable } from "./harness";

describe("useCamera", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNuxtState(["camera-host"], { reset: true });
  });

  afterEach(() => {
    resetCameraTransport();
    clearNuxtState(
      [
        "camera-status",
        "camera-info",
        "camera-library",
        "camera-error",
        "camera-library-loading",
        "camera-want-connection",
        "camera-retry-attempt",
      ],
      { reset: true },
    );
  });

  it("connects through the active transport and loads the library", async () => {
    const transport = makeFakeTransport({
      listMedia: vi.fn(async () => [makeMediaItem()]),
    });
    setCameraTransport(transport);

    const camera = await mountComposable(() => useCamera());
    await camera.connect();

    expect(transport.connect).toHaveBeenCalledWith(camera.host.value);
    expect(camera.isConnected.value).toBe(true);
    expect(camera.library.value).toHaveLength(1);
  });

  it("reports unavailable transports instead of connecting", async () => {
    setCameraTransport(makeFakeTransport({ available: false }));

    const camera = await mountComposable(() => useCamera());
    await camera.connect();

    expect(camera.isConnected.value).toBe(false);
    expect(camera.error.value).toContain("desktop app");
  });

  it("surfaces a connect failure as an error, not a thrown exception", async () => {
    setCameraTransport(
      makeFakeTransport({
        connect: vi.fn(async () => {
          throw new Error("no route to host");
        }),
      }),
    );

    const camera = await mountComposable(() => useCamera());
    await expect(camera.connect()).resolves.toBeUndefined();
    expect(camera.error.value).toBe("no route to host");
    expect(camera.isConnected.value).toBe(false);
  });

  it("keeps the message when the transport rejects with a bare string", async () => {
    setCameraTransport(
      makeFakeTransport({
        connect: vi.fn(() => Promise.reject("connecting to 192.168.42.1:6666 timed out")),
      }),
    );

    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    expect(camera.error.value).toBe("connecting to 192.168.42.1:6666 timed out");
  });

  it("subscribes to disconnect through the transport, not Tauri directly", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);

    const camera = await mountComposable(() => useCamera());
    await camera.connect();

    expect(transport.onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("tears the session down on disconnect", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);

    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    await camera.disconnect();

    expect(transport.disconnect).toHaveBeenCalled();
    expect(camera.isConnected.value).toBe(false);
    expect(camera.library.value).toEqual([]);
  });

  it("saves only addresses that can work, and remembers them", async () => {
    setCameraTransport(makeFakeTransport());
    const camera = await mountComposable(() => useCamera());

    expect(camera.setHost("http://10.0.0.5/")).toBeNull();
    expect(camera.host.value).toBe("10.0.0.5");
    expect(localStorage.getItem("luna-camera-host")).toBe("10.0.0.5");

    expect(camera.setHost("10.0.0.5:18080")).toContain("port");
    expect(camera.host.value).toBe("10.0.0.5");

    expect(camera.setHost("")).toBeNull();
    expect(camera.host.value).toBe("192.168.42.1");
  });

  it("ignores a stored address that cannot work", async () => {
    localStorage.setItem("luna-camera-host", "127.0.0.1:18080");
    clearNuxtState(["camera-host"], { reset: true });
    setCameraTransport(makeFakeTransport());
    const camera = await mountComposable(() => useCamera());
    expect(camera.host.value).toBe("192.168.42.1");
  });
});

describe("useCamera when the connection drops", () => {
  let drop: Array<() => void> = [];

  function transportThatDrops(overrides: Parameters<typeof makeFakeTransport>[0] = {}) {
    drop = [];
    const transport = makeFakeTransport({
      onDisconnect: vi.fn(async (handler: () => void) => {
        drop.push(handler);
        return () => {};
      }),
      ...overrides,
    });
    setCameraTransport(transport);
    return transport;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await (await mountComposable(() => useCamera())).disconnect();
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("listens once, whoever connects", async () => {
    const transport = transportThatDrops();
    const first = await mountComposable(() => useCamera());
    const second = await mountComposable(() => useCamera());
    await first.connect();
    await first.disconnect();
    await second.connect();
    expect(transport.onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("reconnects on its own, showing that it does and no error", async () => {
    const transport = transportThatDrops();
    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    expect(camera.reconnecting.value).toBe(false);

    drop[0]!();
    expect(camera.reconnecting.value).toBe(true);
    expect(camera.error.value).toBeNull();

    await vi.advanceTimersByTimeAsync(1000);
    expect(transport.connect).toHaveBeenCalledTimes(2);
    expect(camera.isConnected.value).toBe(true);
    expect(camera.reconnecting.value).toBe(false);
  });

  it("stops trying when cancelled", async () => {
    const transport = transportThatDrops();
    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    drop[0]!();
    await camera.disconnect();
    expect(camera.reconnecting.value).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(transport.connect).toHaveBeenCalledTimes(1);
  });

  it("closes a connection that arrives after the cancel", async () => {
    let answer: (() => void) | undefined;
    const info = { host: "192.168.42.1" };
    const connect = vi
      .fn()
      .mockResolvedValueOnce(info)
      .mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(info))));
    const transport = transportThatDrops({ connect });
    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    drop[0]!();
    await vi.advanceTimersByTimeAsync(1000);
    expect(camera.status.value).toBe("connecting");

    await camera.disconnect();
    vi.mocked(transport.disconnect).mockClear();
    answer!();
    await vi.advanceTimersByTimeAsync(0);
    expect(camera.isConnected.value).toBe(false);
    expect(transport.disconnect).toHaveBeenCalledTimes(1);
  });

  it("says nothing about a drop that follows the user's own disconnect", async () => {
    transportThatDrops();
    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    await camera.disconnect();
    drop[0]!();
    expect(camera.reconnecting.value).toBe(false);
    expect(camera.error.value).toBeNull();
  });
});
