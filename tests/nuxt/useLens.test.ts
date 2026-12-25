import { afterEach, describe, expect, it, vi } from "vitest";
import type { CameraEvent } from "~/utils/cameraEvents";
import { decodeMessage, encodeMessage, MSG } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

function camera(lens: { type?: string }) {
  let emit: (event: CameraEvent) => void = () => {};
  setCameraTransport(
    makeFakeTransport({
      command: vi.fn(async (code: number, body: Uint8Array) => {
        if (code !== 8 || !lens.type) return new Uint8Array(0);
        const asked = decodeMessage(MSG.GetOptions, body).option_types as string[];
        if (!asked.includes("LENS_ACCESSORIES_INFO")) return new Uint8Array(0);
        return encodeMessage(MSG.GetOptionsResp, {
          option_types: asked,
          value: { lens_accessories_info: { lens_accessories_type: lens.type } },
        });
      }),
      onEvent: vi.fn(async (handler: (event: CameraEvent) => void) => {
        emit = handler;
        return () => {};
      }),
    }),
  );
  useState<string>("camera-status").value = "connected";
  return (code: number) => emit({ kind: "notification", code, body: [] });
}

const mountLens = () =>
  mountComposable(() => {
    useLensDetection();
    return useLens();
  });

describe("useLens", () => {
  afterEach(() => {
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
    localStorage.clear();
  });

  it("reads the lens on connect and again when the camera says it changed", async () => {
    const lens = { type: "LENS_BLACK_MIST" };
    const notify = camera(lens);
    const { info, scale } = await mountLens();
    await vi.waitFor(() => expect(info.value?.label).toBe("Black mist filter"));
    expect(scale.value).toBe(1);

    lens.type = "LENS_TELEPHOTO_50MM";
    notify(8333);
    await vi.waitFor(() => expect(scale.value).toBe(1.5));
  });

  it("knows nothing on firmware that does not answer, and takes a manual choice", async () => {
    camera({});
    const { detected, scale, choose } = await mountLens();
    expect(detected.value).toBeNull();
    choose("tele");
    expect(scale.value).toBe(1.5);
    expect(localStorage.getItem("lens-choice")).toBe("tele");
  });
});
