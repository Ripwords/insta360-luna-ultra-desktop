import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { effectScope, type EffectScope } from "vue";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

let page: EffectScope | undefined;

async function openPage(transport = makeFakeTransport()) {
  setCameraTransport(transport);
  const camera = await mountComposable(() => {
    page = effectScope(true);
    page.run(() => useCameraSearch());
    return useCamera();
  });
  await vi.advanceTimersByTimeAsync(0);
  return { camera, transport };
}

beforeEach(() => vi.useFakeTimers());

afterEach(async () => {
  page?.stop();
  page = undefined;
  await (await mountComposable(() => useCamera())).disconnect();
  vi.useRealTimers();
  resetCameraTransport();
  clearNuxtState(undefined, { reset: true });
});

describe("looking for the camera", () => {
  it("connects without being asked", async () => {
    const { camera, transport } = await openPage();
    expect(transport.connect).toHaveBeenCalledTimes(1);
    expect(camera.isConnected.value).toBe(true);
    expect(camera.searching.value).toBe(false);
  });

  it("keeps trying until the camera answers, and keeps the reason in view", async () => {
    const connect = vi
      .fn(makeFakeTransport().connect)
      .mockRejectedValueOnce(new Error("timed out"))
      .mockRejectedValueOnce(new Error("timed out"));
    const { camera } = await openPage(makeFakeTransport({ connect }));
    expect(camera.searching.value).toBe(true);
    expect(camera.error.value).toContain("timed out");
    await vi.advanceTimersByTimeAsync(3000);
    expect(camera.error.value).toContain("timed out");
    await vi.advanceTimersByTimeAsync(3000);
    expect(connect).toHaveBeenCalledTimes(3);
    expect(camera.isConnected.value).toBe(true);
    expect(camera.error.value).toBeNull();
  });

  it("stays disconnected after Disconnect, until asked to connect", async () => {
    const { camera, transport } = await openPage();
    await camera.disconnect();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(transport.connect).toHaveBeenCalledTimes(1);
    expect(camera.searching.value).toBe(false);
    await camera.connect();
    expect(camera.isConnected.value).toBe(true);
  });

  it("stops when the page closes", async () => {
    const connect = vi.fn(async () => Promise.reject(new Error("timed out")));
    const { camera } = await openPage(makeFakeTransport({ connect }));
    page!.stop();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(camera.searching.value).toBe(false);
  });

  it("does nothing outside the desktop app", async () => {
    const { transport } = await openPage(makeFakeTransport({ available: false }));
    expect(transport.connect).not.toHaveBeenCalled();
  });
});
