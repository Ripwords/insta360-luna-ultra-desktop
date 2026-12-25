import { describe, expect, it } from "vitest";
import { decodeCameraNotification } from "~/utils/cameraEvents";

const f64 = (value: number): number[] => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value, true);
  return [...bytes];
};

describe("decodeCameraNotification", () => {
  it("reads battery level and its power source", () => {
    const body = new Uint8Array([10, 8, 8, 1, 16, 63, 24, 100, 40, 41]);
    expect(decodeCameraNotification(8196, body)).toEqual({
      type: "battery",
      status: expect.objectContaining({ battery_level: 63, battery_scale: 100 }),
    });
  });

  it("reads the card state, whose zero means fine and is left out", () => {
    expect(decodeCameraNotification(8198, new Uint8Array([16, 2]))).toEqual({
      type: "card",
      state: "STOR_CS_PASS",
    });
    expect(decodeCameraNotification(8198, new Uint8Array([8, 1]))).toEqual({
      type: "card",
      state: "STOR_CS_NOCARD",
    });
  });

  it("reports a full card", () => {
    expect(decodeCameraNotification(8199, new Uint8Array(0))).toEqual({
      type: "card",
      state: "STOR_CS_NOSPACE",
    });
  });

  it("reads temperature and remaining time", () => {
    expect(decodeCameraNotification(8214, new Uint8Array([8, 3, 16, 70]))).toEqual({
      type: "temperature",
      level: 3,
    });
    expect(decodeCameraNotification(8225, new Uint8Array([8, 90]))).toEqual({
      type: "remaining",
      seconds: 90,
    });
  });

  it("says to look again when the lens or the mode changes", () => {
    expect(decodeCameraNotification(8333, new Uint8Array(0))).toEqual({ type: "lens" });
    expect(decodeCameraNotification(8341, new Uint8Array(0))).toEqual({ type: "lens" });
    expect(decodeCameraNotification(8275, new Uint8Array(0))).toEqual({ type: "mode" });
  });

  it("reads the zoom reset the camera makes on a mode change", () => {
    const options = [0xa9, 0x03, ...f64(1)];
    const body = new Uint8Array([8, 53, 18, options.length, ...options, 24, 7]);
    expect(decodeCameraNotification(8334, body)).toEqual({
      type: "options",
      options: { zoom_scale: 1 },
      functionMode: "FUNCTION_MODE_NORMAL_VIDEO",
    });
  });

  it("ignores what it does not know", () => {
    expect(decodeCameraNotification(9999, new Uint8Array([8, 1]))).toBeNull();
    expect(decodeCameraNotification(8196, new Uint8Array(0))).toBeNull();
  });
});
