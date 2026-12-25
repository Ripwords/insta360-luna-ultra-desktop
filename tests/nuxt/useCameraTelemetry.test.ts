import { afterEach, describe, expect, it, vi } from "vitest";
import type { CameraEvent } from "~/utils/cameraEvents";
import { decodeMessage, encodeMessage, MSG } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

async function setup() {
  let emit: (event: CameraEvent) => void = () => {};
  const state = { photo: "PHOTO_NONE", video: "VIDEO_NORMAL" };
  setCameraTransport(
    makeFakeTransport({
      command: vi.fn(async (code: number, body: Uint8Array) => {
        if (code !== 8) return new Uint8Array(0);
        return encodeMessage(MSG.GetOptionsResp, {
          option_types: decodeMessage(MSG.GetOptions, body).option_types as string[],
          value: { photo_sub_mode: state.photo, video_sub_mode: state.video },
        });
      }),
      onEvent: vi.fn(async (handler: (event: CameraEvent) => void) => {
        emit = handler;
        return () => {};
      }),
    }),
  );
  useState<string>("camera-status").value = "connected";
  const app = await mountComposable(() => {
    useCameraTelemetryFeed();
    return { ...useCameraTelemetry(), ...useCameraSettings(), ...useCameraCapture() };
  });
  await vi.waitFor(() => expect(useState<boolean>("camera-settings-loading").value).toBe(false));
  return {
    app,
    state,
    notify: (code: number, body: number[]) => emit({ kind: "notification", code, body }),
  };
}

describe("useCameraTelemetryFeed", () => {
  afterEach(() => {
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("warns about heat and a missing card", async () => {
    const { app, notify } = await setup();
    notify(8214, [8, 2]);
    expect(app.alerts.value[0]!.text).toContain("hot");
    notify(8199, []);
    expect(app.alerts.value.map((alert) => alert.text)).toEqual([
      "Storage is full",
      "The camera is getting hot",
    ]);
  });

  it("holds back a new recording while the camera shuts down from heat, not for its card", async () => {
    const { notify } = await setup();
    const block = useState<string | null>("camera-capture-block");
    notify(8199, []);
    await nextTick();
    expect(block.value).toBeNull();
    useState<number>("camera-temperature").value = 4;
    await nextTick();
    expect(block.value).toBe("Too hot, the camera is shutting down");
    useState<string>("camera-status").value = "disconnected";
    await nextTick();
    expect(block.value).toBeNull();
  });

  it("still takes news while an unrelated setting is saving", async () => {
    const { app, notify } = await setup();
    app.settings.value = { ...app.settings.value, zoom_scale: 6 };
    void app.update("AF_MODE", "af_mode", "AF_MODE_AFS");
    notify(8334, [8, 53, 18, 10, 169, 3, 0, 0, 0, 0, 0, 0, 240, 63, 24, 6]);
    expect(app.settings.value.zoom_scale).toBe(1);
  });

  it("takes the zoom reset announced under the mode it left", async () => {
    const { app, notify } = await setup();
    app.settings.value = { ...app.settings.value, zoom_scale: 6 };
    // {1: 53, 2: {53: 1.0}, 3: 6}
    notify(8334, [8, 53, 18, 10, 169, 3, 0, 0, 0, 0, 0, 0, 240, 63, 24, 6]);
    expect(app.settings.value.zoom_scale).toBe(1);
  });

  it("keeps the gimbal mode when only the follow speed is announced", async () => {
    const { app, notify } = await setup();
    app.settings.value = {
      ...app.settings.value,
      gimbal_options: { gimbal_mode: 4, gimbal_follow_speed: 3 },
    };
    const body = encodeMessage(MSG.PhotographyOptions, {
      gimbal_options: { gimbal_follow_speed: 1 },
    });
    notify(8334, [8, 91, 18, body.length, ...body, 24, 7]);
    expect(app.settings.value.gimbal_options).toEqual({ gimbal_mode: 4, gimbal_follow_speed: 1 });
  });

  it("follows a mode change made on the camera", async () => {
    const { app, state, notify } = await setup();
    state.video = "VIDEO_NONE";
    state.photo = "PHOTO_SINGLE";
    notify(8275, []);
    await vi.waitFor(() => expect(app.modeId.value).toBe("photo"));
    expect(app.mode.value).toBe("FUNCTION_MODE_NORMAL_IMAGE");
  });
});
