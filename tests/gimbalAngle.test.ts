import { afterEach, describe, expect, it, vi } from "vitest";
import {
  angleWithinReach,
  decodeGimbalAngle,
  encodeGimbalAngle,
  readGimbalAngle,
  sendGimbalAngle,
  unwrapPan,
} from "~/utils/gimbalAngle";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "./helpers/fakeTransport";

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(" ");
const bytes = (text: string) => Uint8Array.from(text.split(" "), (pair) => parseInt(pair, 16));

afterEach(() => resetCameraTransport());

describe("encodeGimbalAngle", () => {
  it("writes roll, tilt and pan as floats in field 5, zeros included", () => {
    expect(hex(encodeGimbalAngle({ pan: 0, tilt: 0 }))).toBe(
      "08 05 2a 0f 0d 00 00 00 00 15 00 00 00 00 1d 00 00 00 00",
    );
    expect(hex(encodeGimbalAngle({ pan: 30, tilt: 10 }))).toBe(
      "08 05 2a 0f 0d 00 00 00 00 15 00 00 20 41 1d 00 00 f0 41",
    );
  });

  it("wraps pan into the range the camera accepts", () => {
    expect(encodeGimbalAngle({ pan: 200, tilt: 0 })).toEqual(
      encodeGimbalAngle({ pan: -160, tilt: 0 }),
    );
  });
});

describe("decodeGimbalAngle", () => {
  it("reads tilt from field 3 and pan from field 4", () => {
    expect(decodeGimbalAngle(bytes("08 01 1d 00 00 20 41 25 00 00 f0 41"))).toEqual({
      pan: 30,
      tilt: 10,
    });
  });

  it("takes an axis left out for zero, as long as something was said", () => {
    expect(decodeGimbalAngle(bytes("25 00 00 f0 41"))).toEqual({ pan: 30, tilt: 0 });
  });

  it("does not take an empty or unrelated answer for the centre", () => {
    expect(decodeGimbalAngle(new Uint8Array(0))).toBeNull();
    expect(decodeGimbalAngle(bytes("08 01"))).toBeNull();
    expect(decodeGimbalAngle(bytes("25 00 00 c0 7f"))).toBeNull();
  });
});

describe("unwrapPan", () => {
  it("puts pan on one unbroken line whose ends are the gimbal's own stops", () => {
    expect(unwrapPan(-58)).toBe(-58);
    expect(unwrapPan(170)).toBe(170);
    expect(unwrapPan(-170)).toBe(190);
    expect(unwrapPan(-125)).toBe(235);
  });
});

describe("angleWithinReach", () => {
  it("knows the stops", () => {
    expect(angleWithinReach({ pan: 0, tilt: 0 })).toBe(true);
    expect(angleWithinReach({ pan: -90, tilt: 0 })).toBe(false);
    expect(angleWithinReach({ pan: 0, tilt: -70 })).toBe(false);
  });
});

describe("talking to the camera", () => {
  it("asks with action 6 and sets with action 5, both on 226", async () => {
    const command = vi.fn(async () => bytes("1d 00 00 20 41 25 00 00 f0 41"));
    setCameraTransport(makeFakeTransport({ command }));
    expect(await readGimbalAngle()).toEqual({ pan: 30, tilt: 10 });
    expect(command).toHaveBeenLastCalledWith(226, bytes("08 06"));
    await sendGimbalAngle({ pan: 30, tilt: 10 });
    expect(command).toHaveBeenLastCalledWith(226, encodeGimbalAngle({ pan: 30, tilt: 10 }));
  });
});
