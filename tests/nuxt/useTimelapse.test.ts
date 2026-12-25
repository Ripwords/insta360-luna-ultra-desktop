import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TIMELAPSE_INTERVAL_FIELD as FIELD } from "~/composables/useTimelapse";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const EMPTY = new Uint8Array(0);

function camera() {
  const cam = {
    interval: 1000,
    /** Kept whatever is asked for. */
    stuck: false,
    state: "NOT_CAPTURE",
    sent: [] as number[],
    /** One entry per write, each settled by the test. */
    gates: null as (() => Promise<void>)[] | null,
  };
  const command = async (code: number, body: Uint8Array) => {
    cam.sent.push(code);
    if (code === 17) {
      return encodeMessage(MSG.GetTimelapseOptionsResp, {
        timelapse_options: { lapseTime: cam.interval },
      });
    }
    if (code === 18) {
      await cam.gates?.shift()?.();
      const { timelapse_options: options } = decodeMessage(MSG.SetTimelapseOptions, body);
      if (!cam.stuck) cam.interval = Number((options as ProtoObject).lapseTime);
    }
    if (code === 15) {
      return encodeMessage(MSG.GetCurrentCaptureStatusResp, { status: { state: cam.state } });
    }
    return EMPTY;
  };
  setCameraTransport(makeFakeTransport({ command: vi.fn(command) }));
  return cam;
}

const settle = () => vi.advanceTimersByTimeAsync(20);

async function connected() {
  useState<string>("camera-status").value = "connected";
  const all = await mountComposable(() => ({
    capture: useCameraCapture(),
    settings: useCameraSettings(),
    timelapse: useTimelapse(),
    lens: useLens(),
  }));
  await settle();
  await all.timelapse.loadInterval();
  return all;
}

describe("the timelapse interval", () => {
  beforeEach(() => void vi.useFakeTimers());

  afterEach(async () => {
    useState<string>("camera-status").value = "disconnected";
    await vi.advanceTimersByTimeAsync(20000);
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("shows what the camera kept when that is not what was asked for", async () => {
    const cam = camera();
    const { timelapse, settings } = await connected();
    cam.stuck = true;
    await timelapse.setInterval(5000);
    expect(timelapse.interval.value).toBe(1000);
    expect(settings.verdict(FIELD)).toBe("differs");
  });

  it("goes back to the confirmed interval when refused", async () => {
    const cam = camera();
    const { timelapse, settings } = await connected();
    cam.gates = [() => Promise.reject(new Error("code 500"))];
    await timelapse.setInterval(5000);
    expect(timelapse.interval.value).toBe(1000);
    expect(settings.verdict(FIELD)).toBe("rejected");
    expect(settings.isSaving(FIELD)).toBe(false);
  });

  it("lets an earlier refusal leave a newer choice alone", async () => {
    const cam = camera();
    const { timelapse, settings } = await connected();
    let refuse = () => {};
    let accept = () => {};
    cam.gates = [
      () => new Promise<void>((_, reject) => (refuse = () => reject(new Error("code 500")))),
      () => new Promise<void>((resolve) => (accept = resolve)),
    ];
    void timelapse.setInterval(2000);
    await settle();
    void timelapse.setInterval(5000);
    await settle();
    refuse();
    await settle();
    expect(timelapse.interval.value).toBe(5000);
    expect(settings.isSaving(FIELD)).toBe(true);
    accept();
    await settle();
    expect(timelapse.interval.value).toBe(5000);
    expect(settings.verdict(FIELD)).toBe("confirmed");
  });

  it("is held while recording", async () => {
    const cam = camera();
    const { timelapse, settings } = await connected();
    cam.state = "TIMELAPSE_CAPTURE";
    await vi.advanceTimersByTimeAsync(3000);
    await timelapse.setInterval(5000);
    expect(cam.sent).not.toContain(18);
    expect(timelapse.interval.value).toBe(1000);
    expect(settings.error.value).toBeTruthy();
  });

  it("forgets a write the camera it was sent to never answered", async () => {
    const cam = camera();
    const { timelapse } = await connected();
    let accept = () => {};
    cam.gates = [() => new Promise<void>((resolve) => (accept = resolve))];
    void timelapse.setInterval(5000);
    await settle();
    useState<string>("camera-status").value = "disconnected";
    await settle();
    accept();
    await settle();
    expect(timelapse.interval.value).toBeNull();
  });

  it("is read again by reload, along with the settings and the lens", async () => {
    const cam = camera();
    const { timelapse, settings } = await connected();
    cam.interval = 3000;
    cam.sent.length = 0;
    const done = settings.reload();
    expect(settings.loading.value).toBe(true);
    await settle();
    await done;
    expect(timelapse.interval.value).toBe(3000);
    expect(cam.sent).toEqual(expect.arrayContaining([8, 10, 17]));
    expect(settings.loading.value).toBe(false);
  });
});
