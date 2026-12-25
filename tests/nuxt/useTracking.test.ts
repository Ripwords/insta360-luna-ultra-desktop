import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRACK_STALE_MS, TRACK_START_MS } from "~/composables/useTracking";
import type { CameraEvent } from "~/utils/cameraEvents";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const TRACKING = [16, 2];
const BOX = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };

function setup(fails: (code: number) => boolean = () => false) {
  const codes: number[] = [];
  let emit: (event: CameraEvent) => void = () => {};
  setCameraTransport(
    makeFakeTransport({
      command: vi.fn(async (code: number) => {
        codes.push(code);
        if (fails(code)) throw new Error("refused");
        return new Uint8Array(0);
      }),
      onEvent: vi.fn(async (handler: (event: CameraEvent) => void) => {
        emit = handler;
        return () => {};
      }),
    }),
  );
  useState<string>("camera-status").value = "connected";
  useState<boolean>("liveview-active").value = true;
  return {
    fail: (next: (code: number) => boolean) => (fails = next),
    /** Only what tracking itself sends; settings are read on connect as well. */
    sent: () => codes.filter((code) => code > 200),
    sample: () => emit({ kind: "track", body: TRACKING }),
    idle: () => emit({ kind: "track", body: [16, 0] }),
  };
}

const mountTracking = () =>
  mountComposable(() => {
    useTrackingFeed();
    return useTracking();
  });

describe("useTracking", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("counts as tracking only once the camera sends a sample", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    await tracking.trackBox(BOX);
    expect(camera.sent()).toEqual([237]);
    expect(tracking.starting.value).toBe(true);
    expect(tracking.active.value).toBe(false);

    camera.sample();
    expect(tracking.starting.value).toBe(false);
    expect(tracking.active.value).toBe(true);

    await vi.advanceTimersByTimeAsync(TRACK_STALE_MS + 1);
    expect(tracking.active.value).toBe(false);
  });

  it("says so when nothing was found", async () => {
    setup();
    const tracking = await mountTracking();
    await tracking.trackBox(BOX);
    await vi.advanceTimersByTimeAsync(TRACK_START_MS + 1);
    expect(tracking.starting.value).toBe(false);
    expect(tracking.error.value).toContain("nothing to track");
  });

  it("closes auto detection before cancelling", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    await tracking.trackAuto();
    await tracking.stop();
    expect(camera.sent()).toEqual([246, 231, 238]);
    expect(tracking.auto.value).toBe(false);
  });

  it("forgets the attempt when the camera refuses", async () => {
    setup(() => true);
    const tracking = await mountTracking();
    await tracking.trackAuto();
    expect(tracking.auto.value).toBe(false);
    expect(tracking.starting.value).toBe(false);
    expect(tracking.error.value).toBeTruthy();
  });

  it("forgets everything when the picture stops", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    camera.sample();
    tracking.selecting.value = true;
    useState<boolean>("liveview-active").value = false;
    await nextTick();
    expect(tracking.active.value).toBe(false);
    expect(tracking.selecting.value).toBe(false);
  });

  it("still cancels when closing auto detection fails, and keeps Stop within reach", async () => {
    const camera = setup((code) => code === 231);
    const tracking = await mountTracking();
    await tracking.trackAuto();
    expect(await tracking.stop()).toBe(false);
    expect(camera.sent()).toEqual([246, 231, 238]);
    expect(tracking.auto.value).toBe(true);
    expect(tracking.error.value).toBeTruthy();
  });

  it("sends one Stop however often it is pressed", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    await tracking.trackBox(BOX);
    await Promise.all([tracking.stop(), tracking.stop()]);
    expect(camera.sent()).toEqual([237, 238]);
  });

  it("keeps a failed action on screen while samples keep coming", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    await tracking.trackBox(BOX);
    camera.sample();
    camera.fail(() => true);
    await tracking.compose({ x: 0.5, y: 0.5 });
    camera.sample();
    expect(tracking.error.value).toBeTruthy();
    tracking.dismissError();
    expect(tracking.error.value).toBeNull();
  });

  it("drops an old acquisition error once the camera reports a subject", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    await tracking.trackBox(BOX);
    await vi.advanceTimersByTimeAsync(TRACK_START_MS + 1);
    expect(tracking.error.value).toBeTruthy();
    camera.sample();
    expect(tracking.error.value).toBeNull();
  });

  it("owns the gimbal until it ends", async () => {
    const camera = setup();
    const tracking = await mountTracking();
    const gimbal = await mountComposable(() => useGimbal());
    await tracking.trackBox(BOX);
    camera.sample();
    expect(gimbal.owner.value).toBe("tracking");

    expect(await gimbal.claim("manual")).toBe(true);
    expect(camera.sent()).toEqual([237, 238]);
    camera.sample();
    await vi.advanceTimersByTimeAsync(0);
    expect(gimbal.owner.value).toBe("manual");
    expect(tracking.active.value).toBe(false);
  });

  it("takes ownership of tracking that was started on the camera", async () => {
    const camera = setup();
    await mountTracking();
    const gimbal = await mountComposable(() => useGimbal());
    camera.sample();
    await vi.advanceTimersByTimeAsync(0);
    expect(gimbal.owner.value).toBe("tracking");
    await vi.advanceTimersByTimeAsync(TRACK_STALE_MS + 1);
    expect(gimbal.owner.value).toBe("none");
  });

  it("gives up on choosing a box when the camera changes mode", async () => {
    setup();
    const tracking = await mountTracking();
    tracking.selecting.value = true;
    useState<string>("camera-settings-mode").value = "FUNCTION_MODE_NORMAL_IMAGE";
    await nextTick();
    expect(tracking.selecting.value).toBe(false);
  });
});
