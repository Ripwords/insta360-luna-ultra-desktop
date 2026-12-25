import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_LIMIT_MS, SETTLE_POLL_MS } from "~/composables/useCameraSettings";
import {
  decodeMessage,
  encodeMessage,
  MSG,
  type ProtoObject,
  type ProtoValue,
} from "~/utils/lunaProto";
import { reading } from "~/utils/lunaSettings";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const EMPTY = new Uint8Array(0);
const VIDEO = "FUNCTION_MODE_NORMAL_VIDEO";
const PHOTO = "FUNCTION_MODE_NORMAL_IMAGE";

/** Which stored field answers each option type these tests ask for. */
const FIELD: Record<string, string> = {
  SHARPNESS: "sharpness",
  EXPOSURE_BIAS: "exposure_bias",
  EXPOSURE_MODE: "exposure_mode",
  STILL_EXPOSURE_OPTIONS: "still_exposure",
  VIDEO_EXPOSURE_OPTIONS: "video_exposure",
  RECORD_RESOLUTION: "record_resolution",
  PHOTO_RESOLUTION: "photo_resolution",
  RAW_CAPTURE_TYPE: "raw_capture_type",
  LIVE_PHOTO: "live_photo",
  COLOR_MODE: "color_mode",
  VIDEO_GAMMA_MODE: "gamma_mode",
  FILTER_INTENSITY: "filter_intensity",
  ZOOM_SCALE: "zoom_scale",
  WHITE_BALANCE_VALUE: "white_balance_value",
};

/** Keeps a set of options per function mode, and stores what it accepts. */
function camera() {
  const cam = {
    banks: { [VIDEO]: {}, [PHOTO]: {} } as Record<string, ProtoObject>,
    writes: [] as { mode: string; types: string[] }[],
    reads: [] as { mode: string; types: string[] }[],
    refuse: new Set<string>(),
    silent: false,
    fails: new Set<string>(),
    /** Answers wait on this, having read what was stored when they were asked. */
    hold: null as Promise<void> | null,
    /** What else the camera changes when an option type is written. */
    also: {} as Record<string, ProtoObject>,
  };
  const command = async (code: number, body: Uint8Array) => {
    if (code === 9) {
      const request = decodeMessage(MSG.SetPhotographyOptions, body);
      const mode = String(request.function_mode ?? VIDEO);
      const types = request.option_types as string[];
      cam.writes.push({ mode, types });
      if (types.some((type) => cam.fails.has(type))) throw new Error("code 500");
      const value = (request.value as ProtoObject | undefined) ?? {};
      const accepted = types.filter((type) => !cam.refuse.has(type));
      for (const type of accepted) {
        const field = FIELD[type]!;
        const stored: Record<string, ProtoValue | undefined> = { ...cam.banks[mode] };
        if (value[field] !== undefined) stored[field] = value[field];
        cam.banks[mode] = { ...stored, ...cam.also[type] };
      }
      return accepted.length
        ? encodeMessage(MSG.SetPhotographyOptionsResp, { success_types: accepted })
        : EMPTY;
    }
    if (code === 10) {
      const request = decodeMessage(MSG.GetPhotographyOptions, body);
      const mode = String(request.function_mode ?? VIDEO);
      const types = request.option_types as string[];
      cam.reads.push({ mode, types });
      const bank = cam.banks[mode] ?? {};
      const value: ProtoObject = {};
      for (const type of types) if (FIELD[type]) value[FIELD[type]] = bank[FIELD[type]];
      const silent = cam.silent;
      if (cam.hold) await cam.hold;
      return silent
        ? EMPTY
        : encodeMessage(MSG.GetPhotographyOptionsResp, { option_types: types, value });
    }
    return EMPTY;
  };
  setCameraTransport(makeFakeTransport({ command: vi.fn(command) }));
  return cam;
}

function held(cam: ReturnType<typeof camera>): () => void {
  let release = () => {};
  cam.hold = new Promise<void>((resolve) => (release = resolve));
  return () => {
    cam.hold = null;
    release();
  };
}

async function connected() {
  useState<string>("camera-status").value = "connected";
  const settings = await mountComposable(() => useCameraSettings());
  await vi.advanceTimersByTimeAsync(10);
  return settings;
}

describe("settings reads and writes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    useState<string>("camera-status").value = "disconnected";
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS * 3);
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("drops a read for a mode the camera has left", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    cam.banks[PHOTO] = { sharpness: 1 };
    const camSettings = await connected();
    expect(camSettings.settings.value.sharpness).toBe(2);
    const release = held(cam);
    void camSettings.load();
    await vi.advanceTimersByTimeAsync(1);
    camSettings.mode.value = PHOTO;
    await vi.advanceTimersByTimeAsync(1);
    expect(camSettings.settings.value.sharpness).toBeUndefined();
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(camSettings.settings.value.sharpness).toBe(1);
    expect(camSettings.loading.value).toBe(false);
  });

  it("queues one follow-up for any number of reloads during a read", async () => {
    const cam = camera();
    const camSettings = await connected();
    cam.reads.length = 0;
    await camSettings.load();
    const perLoad = cam.reads.length;
    cam.reads.length = 0;
    const all = [camSettings.load(), camSettings.load(), camSettings.load()];
    await Promise.all(all);
    expect(cam.reads.length).toBe(perLoad * 2);
  });

  it("keeps a change made while a read was under way", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    const camSettings = await connected();
    const release = held(cam);
    void camSettings.load();
    await vi.advanceTimersByTimeAsync(1);
    cam.hold = null;
    await camSettings.update("SHARPNESS", "sharpness", 1);
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(camSettings.settings.value.sharpness).toBe(1);
  });

  it("goes back only on the field that was refused", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2, exposure_bias: 1 };
    const { update, setExposureBias, settings, verdict, error } = await connected();
    cam.refuse.add("SHARPNESS");
    await Promise.all([update("SHARPNESS", "sharpness", 1), setExposureBias(3)]);
    expect(settings.value).toMatchObject({ sharpness: 2, exposure_bias: 3 });
    expect(verdict("sharpness")).toBe("rejected");
    expect(verdict("exposure_bias")).toBe("confirmed");
    expect(error.value).toBe("The camera did not accept the new Sharpness.");
  });

  it("goes back to the last confirmed value when two changes in a row fail", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    const { update, settings, isSaving } = await connected();
    cam.fails.add("SHARPNESS");
    const writes = [update("SHARPNESS", "sharpness", 1), update("SHARPNESS", "sharpness", 0)];
    expect(isSaving("sharpness")).toBe(true);
    expect(isSaving("exposure_bias")).toBe(false);
    await Promise.all(writes);
    expect(settings.value.sharpness).toBe(2);
    expect(isSaving("sharpness")).toBe(false);
  });

  it("does not take an empty reply for a confirmation", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    const { update, status, verdict } = await connected();
    cam.silent = true;
    await update("SHARPNESS", "sharpness", 0);
    expect(status.value.sharpness?.outcome).toBe("assumed");
    expect(verdict("sharpness")).toBeNull();
  });

  it("tells an unanswered setting from one the camera left at zero", async () => {
    const cam = camera();
    const first = await connected();
    expect(reading(first.settings.value, "sharpness")).toBe(0);
    expect(reading(first.settings.value, "photo_resolution")).toBeNull();
    expect(first.loadFailed.value).toBe(false);
    cam.silent = true;
    first.mode.value = PHOTO;
    await vi.advanceTimersByTimeAsync(10);
    expect(reading(first.settings.value, "sharpness")).toBeNull();
    expect(first.loadFailed.value).toBe(true);
    cam.silent = false;
    await first.reload();
    expect(first.loadFailed.value).toBe(false);
  });

  it("keeps the last values when a reload goes unanswered", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    const { settings, reload, loadFailed } = await connected();
    cam.silent = true;
    await reload();
    expect(settings.value.sharpness).toBe(2);
    expect(loadFailed.value).toBe(true);
  });

  it("finishes an exposure change in the mode it was made in", async () => {
    const cam = camera();
    const { setExposure, mode } = await connected();
    const change = setExposure({ iso: 400, shutter_speed: "SPEED_1D60" });
    mode.value = PHOTO;
    await change;
    const targets = cam.writes.map((write) => write.mode);
    expect(targets.length).toBe(2);
    expect(new Set(targets)).toEqual(new Set([VIDEO]));
    expect(cam.banks[PHOTO]).toEqual({});
  });

  it("reads what a new photo size changed, and says so", async () => {
    const cam = camera();
    cam.banks[PHOTO] = {
      photo_resolution: "PHOTO_4_3",
      raw_capture_type: "RAW_CAPTURE_TYPE_DNG",
      still_exposure: { iso: 400 },
    };
    const camSettings = await connected();
    camSettings.mode.value = PHOTO;
    await vi.advanceTimersByTimeAsync(10);
    cam.also.PHOTO_RESOLUTION = {
      raw_capture_type: "RAW_CAPTURE_TYPE_OFF",
      still_exposure: { iso: 0 },
    };
    await camSettings.setPhotoSize("PHOTO_UHD_4_3");
    expect(reading(camSettings.settings.value, "raw_capture_type")).toBe("RAW_CAPTURE_TYPE_OFF");
    expect(camSettings.adjusted.value).toBe("The camera also changed File type.");
  });

  it("reads the look again after a new video format", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { record_resolution: "RES_3840_2160P30", gamma_mode: "FILTER_FRESH" };
    const { update, settings } = await connected();
    cam.also.RECORD_RESOLUTION = { gamma_mode: "FILTER_NONE" };
    await update("RECORD_RESOLUTION", "record_resolution", "RES_7680_4320P30");
    expect(reading(settings.value, "gamma_mode")).toBe("FILTER_NONE");
  });

  it("does not change the format of a running recording", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { record_resolution: "RES_3840_2160P30" };
    const { update, settings, error } = await connected();
    useState<object | null>("camera-capture-reported").value = {
      state: "NORMAL_CAPTURE",
      seconds: 1,
      activity: "recording",
    };
    await update("RECORD_RESOLUTION", "record_resolution", "RES_7680_4320P30");
    await update("SHARPNESS", "sharpness", 1);
    expect(cam.writes.map((write) => write.types)).toEqual([["SHARPNESS"]]);
    expect(settings.value.record_resolution).toBe("RES_3840_2160P30");
    expect(error.value).toBeNull();
  });

  it("keeps the confirmed zoom apart from what a gesture is asking for", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { zoom_scale: 2 };
    const { nudgeZoom, setZoom, settings } = await connected();
    await nudgeZoom(6);
    expect(settings.value.zoom_scale).toBe(2);
    cam.refuse.add("ZOOM_SCALE");
    await setZoom(9);
    expect(settings.value.zoom_scale).toBe(6);
  });

  it("forgets everything when the connection ends", async () => {
    const cam = camera();
    cam.banks[VIDEO] = { sharpness: 2 };
    const { settings, update, isSaving, loading } = await connected();
    held(cam);
    void update("SHARPNESS", "sharpness", 1);
    await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS);
    useState<string>("camera-status").value = "disconnected";
    expect(settings.value).toEqual({});
    expect(isSaving("sharpness")).toBe(false);
    expect(loading.value).toBe(false);
  });
});
