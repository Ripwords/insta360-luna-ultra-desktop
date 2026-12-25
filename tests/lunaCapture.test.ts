import { afterEach, describe, expect, it, vi } from "vitest";
import {
  captureActivity,
  readCaptureStatus,
  readTimelapseInterval,
  startTimelapse,
  stopRouteFor,
  stopTimelapse,
  writeTimelapseInterval,
} from "~/utils/lunaCapture";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "./helpers/fakeTransport";

const hex = (body: Uint8Array) => Buffer.from(body).toString("hex");

function setup(reply = "") {
  const command = vi.fn(
    async (_code: number, _body: Uint8Array) => new Uint8Array(Buffer.from(reply, "hex")),
  );
  setCameraTransport(makeFakeTransport({ command }));
  return () => command.mock.calls.map(([code, body]) => [code, hex(body)]);
}

describe("timelapse commands", () => {
  afterEach(() => resetCameraTransport());

  it("starts and stops with the captured bodies", async () => {
    const sent = setup();
    await startTimelapse();
    await stopTimelapse();
    expect(sent()).toEqual([
      [22, "0801"],
      [23, "080112196a0230019a0100aa0100ba0100d20100e20200ba0400820a00"],
    ]);
  });

  it("writes the interval in milliseconds with no limit on duration", async () => {
    const sent = setup();
    await writeTimelapseInterval(2000);
    expect(sent()).toEqual([[18, "0a0908ffffffff0f10d00f1001"]]);
  });

  it("reads the interval back", async () => {
    setup("0a05080010e807");
    expect(await readTimelapseInterval()).toBe(1000);
  });

  it("does not invent an interval from an empty answer", async () => {
    setup();
    expect(await readTimelapseInterval()).toBeNull();
  });
});

describe("capture status", () => {
  afterEach(() => resetCameraTransport());

  it("treats an empty reply as no answer, not as idle", async () => {
    setup();
    expect(await readCaptureStatus()).toBeNull();
  });

  it("reads a status without a state as idle, because zero is left out", async () => {
    setup("0a00");
    expect(await readCaptureStatus()).toEqual({
      state: "NOT_CAPTURE",
      seconds: 0,
      activity: "idle",
    });
  });

  it("reads a running recording", async () => {
    setup("0a0408011007");
    expect(await readCaptureStatus()).toEqual({
      state: "NORMAL_CAPTURE",
      seconds: 7,
      activity: "recording",
    });
  });

  it("tells timed shots from recordings", () => {
    for (const state of [
      "SINGLE_SHOOTING",
      "HDR_SHOOTING",
      "SELF_TIMER_SHOOTING",
      "BURST_SHOOTING",
      "SINGLE_POWER_PANO_SHOOTING",
      "HDR_POWER_PANO_SHOOTING",
    ])
      expect(captureActivity(state)).toBe("timed");
    expect(captureActivity("NOT_CAPTURE")).toBe("idle");
    expect(captureActivity("SETTINGS_NEW_VALUE")).toBe("idle");
    expect(captureActivity("TIMELAPSE_CAPTURE")).toBe("recording");
    expect(captureActivity("99")).toBe("recording");
  });

  it("works out how to stop a capture it did not start", () => {
    expect(stopRouteFor("TIMELAPSE_CAPTURE", "video")).toBe("timelapse");
    expect(stopRouteFor("PURE_RECORDING_CAPTURE", "video")).toBe("Capture_MODE_PURE_VIDEO");
    expect(stopRouteFor("SLOW_MOTION_CAPTURE", "video")).toBe("Capture_MODE_SLOWMOTION");
    expect(stopRouteFor("TIMESHIFT_CAPTURE", "video")).toBe("Capture_MODE_TIMESHIFT");
    expect(stopRouteFor("NORMAL_CAPTURE", "timelapse")).toBe("timelapse");
    expect(stopRouteFor("NORMAL_CAPTURE", "photo")).toBe("Capture_MODE_NORMAL");
  });
});
