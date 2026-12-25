import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_LIMIT_MS, SETTLE_POLL_MS } from "~/composables/useCameraSettings";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const SET = 9;
const GET = 10;

/** Accepts every write, and answers reads with whatever `stored` holds. */
function camera(stored: ProtoObject) {
  const writes: ProtoObject[] = [];
  const reads: string[][] = [];
  const command = vi.fn(async (code: number, body: Uint8Array) => {
    if (code === SET) {
      const request = decodeMessage(MSG.SetPhotographyOptions, body);
      writes.push(request);
      return encodeMessage(MSG.SetPhotographyOptionsResp, {
        success_types: request.option_types as string[],
      });
    }
    if (code === GET) {
      const request = decodeMessage(MSG.GetPhotographyOptions, body);
      reads.push(request.option_types as string[]);
      return encodeMessage(MSG.GetPhotographyOptionsResp, { value: stored });
    }
    return new Uint8Array(0);
  });
  setCameraTransport(makeFakeTransport({ command }));
  return { writes, reads };
}

async function connected() {
  useState<string>("camera-status").value = "connected";
  const settings = await mountComposable(() => useCameraSettings());
  await vi.advanceTimersByTimeAsync(0);
  return settings;
}

describe("useCameraSettings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS * 2);
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("never asks for the Kelvin value and the preset together, nor for the focus trigger", async () => {
    const { reads } = camera({});
    await connected();
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.filter((types) => types.includes("WHITE_BALANCE_VALUE"))).toEqual([
      ["WHITE_BALANCE_VALUE"],
    ]);
    expect(reads.flat()).not.toContain("AF_TRIGGER_PARAMS");
  });

  it("waits for a setting the camera applies late", async () => {
    const stored: ProtoObject = {};
    camera(stored);
    const { setMetering, settings, status, saving } = await connected();

    const done = setMetering("METERING_FACE_PRIORITY");
    await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS * 2);
    expect(settings.value.metering_mode).toBe("METERING_FACE_PRIORITY");
    expect(status.value.metering_mode).toBeUndefined();
    expect(saving.value).toBeNull();

    stored.metering_mode = "METERING_FACE_PRIORITY";
    await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
    await done;
    expect(status.value.metering_mode?.outcome).toBe("applied");
  });

  it("reports the camera's value once it has had its time", async () => {
    camera({ white_balance_value: 4000 });
    const { setWhiteBalanceKelvin, settings, status } = await connected();
    const done = setWhiteBalanceKelvin(5600);
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS + SETTLE_POLL_MS);
    await done;
    expect(settings.value.white_balance_value).toBe(4000);
    expect(status.value.white_balance_value).toMatchObject({ outcome: "differs", actual: "4000" });
  });

  it("lets a newer choice win over one still settling", async () => {
    const stored: ProtoObject = { white_balance_value: 4000 };
    camera(stored);
    const { setWhiteBalanceKelvin, settings, status } = await connected();
    const first = setWhiteBalanceKelvin(5600);
    await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
    stored.white_balance_value = 3000;
    await setWhiteBalanceKelvin(3000);
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS);
    await first;
    expect(settings.value.white_balance_value).toBe(3000);
    expect(status.value.white_balance_value?.outcome).toBe("applied");
  });

  it("writes one gimbal option and keeps showing the others", async () => {
    const stored: ProtoObject = { gimbal_options: { gimbal_mode: 2, gimbal_follow_speed: 1 } };
    const { writes } = camera(stored);
    const { setGimbalOption, settings } = await connected();
    stored.gimbal_options = { gimbal_mode: 3, gimbal_follow_speed: 1 };
    await setGimbalOption({ gimbal_mode: 3 });
    expect(writes[0]!.value).toEqual({ gimbal_options: { gimbal_mode: 3 } });
    expect(settings.value.gimbal_options).toEqual({ gimbal_mode: 3, gimbal_follow_speed: 1 });
  });

  it("reads and checks the still exposure in photo mode", async () => {
    const { writes } = camera({
      still_exposure: { program: "ISO_PRIORITY", iso: 400 },
      video_exposure: { program: "ISO_PRIORITY", iso: 100 },
    });
    useState<string>("camera-settings-mode").value = "FUNCTION_MODE_NORMAL_IMAGE";
    const { setExposure, setExposureBias, status } = await connected();
    await setExposure({});
    const exposure = writes.at(-1)!.value as ProtoObject;
    expect(exposure.still_exposure).toMatchObject({ iso: 400 });
    expect(status.value.still_exposure?.outcome).toBe("applied");

    await setExposureBias(3);
    expect(writes.at(-1)!.value).toMatchObject({ exposure_bias: 3, photo_hdr_type: 1 });
  });

  it("spells out the zero size id of a 16:9 photo", async () => {
    const { writes } = camera({ photo_resolution: "PHOTO_16_9" });
    const { setPhotoSize } = await connected();
    await setPhotoSize("PHOTO_16_9");
    expect(writes[0]!.value).toMatchObject({ photo_resolution: "PHOTO_16_9", photo_size_id: 0 });
  });
});
