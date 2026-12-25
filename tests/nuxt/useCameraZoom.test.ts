import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_LIMIT_MS, SETTLE_POLL_MS } from "~/composables/useCameraSettings";
import { ZOOM_SETTLE_MS } from "~/composables/useCameraZoom";
import {
  decodeMessage,
  encodeMessage,
  MSG,
  type ProtoObject,
  type ProtoValue,
} from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const LUNA = { host: "127.0.0.1", deviceName: "Luna Ultra", serial: "FAKE-0001", ssid: "Luna" };

function camera(start: number | undefined) {
  const cam = {
    zoom: start,
    writes: [] as number[],
    reads: 0,
    refuse: false,
    /** What the next reads answer while the lens is still travelling. */
    gliding: [] as number[],
  };
  setCameraTransport(
    makeFakeTransport({
      command: vi.fn(async (code: number, body: Uint8Array) => {
        if (code === 9) {
          const request = decodeMessage(MSG.SetPhotographyOptions, body);
          const zoom = Number((request.value as ProtoObject).zoom_scale);
          cam.writes.push(zoom);
          if (cam.refuse) return new Uint8Array(0);
          cam.zoom = zoom;
          return encodeMessage(MSG.SetPhotographyOptionsResp, { success_types: ["ZOOM_SCALE"] });
        }
        if (code === 10) {
          const types = decodeMessage(MSG.GetPhotographyOptions, body).option_types as string[];
          const value: Record<string, ProtoValue | undefined> = {};
          if (types.includes("ZOOM_SCALE")) {
            cam.reads += 1;
            value.zoom_scale = cam.gliding.shift() ?? cam.zoom;
          }
          return encodeMessage(MSG.GetPhotographyOptionsResp, { option_types: types, value });
        }
        return new Uint8Array(0);
      }),
    }),
  );
  return cam;
}

async function connected(lens: "auto" | "tele" = "auto") {
  useState<string>("camera-status").value = "connected";
  const all = await mountComposable(() => ({
    camera: useCamera(),
    dial: useCameraZoom(),
    wheel: useCameraZoom(),
    lens: useLens(),
    settings: useCameraSettings(),
  }));
  all.lens.choose(lens);
  await vi.advanceTimersByTimeAsync(20);
  return all;
}

const notch = (deltaY: number) => new WheelEvent("wheel", { deltaY, cancelable: true });

describe("useCameraZoom", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    useState<string>("camera-status").value = "disconnected";
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
    localStorage.clear();
  });

  it("commits once the wheel stops, and shows what the camera confirmed", async () => {
    const cam = camera(2);
    const { wheel, dial } = await connected();
    wheel.onWheel(notch(-100));
    expect(dial.pending.value).toBeGreaterThan(2);
    const asked = dial.pending.value;
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS + 50);
    expect(dial.pending.value).toBeNull();
    expect(dial.zoom.value).toBe(asked);
    expect(cam.zoom).toBe(asked);
  });

  it("stays on a clicked stop while the lens is still travelling there", async () => {
    const cam = camera(1);
    const { dial } = await connected();
    cam.gliding = [1.1, 2.4, 5.2];
    dial.jumpTo(6);
    await vi.advanceTimersByTimeAsync(20);
    expect(dial.zoom.value).toBe(6);
    await vi.advanceTimersByTimeAsync(SETTLE_POLL_MS * 4);
    expect(dial.zoom.value).toBe(6);
    expect(dial.busy.value).toBe(false);
  });

  it("takes a zoom the camera rounded as arrived", async () => {
    const cam = camera(1);
    const { dial } = await connected();
    cam.gliding = [2.9999998];
    dial.jumpTo(3);
    await vi.advanceTimersByTimeAsync(20);
    expect(dial.label.value).toBe("3x");
    expect(dial.busy.value).toBe(false);
  });

  it("shows where the camera stopped when it never gets there", async () => {
    const cam = camera(1);
    const { dial } = await connected();
    cam.gliding = Array<number>(50).fill(3.2);
    dial.jumpTo(6);
    await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS + SETTLE_POLL_MS);
    expect(dial.zoom.value).toBe(3.2);
    expect(dial.busy.value).toBe(false);
  });

  it("goes back to where the camera is after a refusal", async () => {
    const cam = camera(2);
    const { wheel } = await connected();
    cam.refuse = true;
    const reads = cam.reads;
    wheel.onWheel(notch(-300));
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS + 50);
    expect(wheel.zoom.value).toBe(2);
    expect(cam.reads).toBeGreaterThan(reads);
  });

  it("lets a drag take over from the wheel, and ignores the wheel until it ends", async () => {
    const cam = camera(2);
    const { wheel, dial } = await connected();
    wheel.onWheel(notch(-100));
    dial.grab();
    dial.nudgeBy(0.1);
    const dragged = dial.pending.value;
    wheel.onWheel(notch(-300));
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS * 2);
    expect(dial.pending.value).toBe(dragged);
    dial.commit();
    await vi.advanceTimersByTimeAsync(20);
    expect(dial.pending.value).toBeNull();
    expect(cam.zoom).toBe(dragged);
  });

  it.each(["mode", "session", "lens"] as const)(
    "drops a gesture when the %s changes",
    async (what) => {
      const cam = camera(2);
      const { wheel, settings, lens } = await connected();
      wheel.onWheel(notch(-100));
      await vi.advanceTimersByTimeAsync(1);
      wheel.onWheel(notch(-100));
      const sent = cam.writes.length;
      if (what === "mode") settings.mode.value = "FUNCTION_MODE_NORMAL_IMAGE";
      if (what === "session") useState<string>("camera-status").value = "disconnected";
      if (what === "lens") lens.choose("tele");
      expect(wheel.pending.value).toBeNull();
      await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS * 2);
      expect(cam.writes.length).toBe(sent);
    },
  );

  it("never shows a zoom the telephoto lens cannot have", async () => {
    const cam = camera(1);
    const { dial } = await connected("tele");
    expect(dial.belowRange.value).toBe(true);
    expect(dial.label.value).toBe("Under 4.5x");
    dial.nudgeBy(-0.1);
    expect(dial.label.value).toBe("4.5x");
    dial.commit();
    await vi.advanceTimersByTimeAsync(20);
    expect(cam.zoom).toBe(3);
    expect(dial.belowRange.value).toBe(false);
  });

  it("stops at the zoom this firmware has", async () => {
    const cam = camera(2);
    const { dial, camera: connection } = await connected();
    connection.info.value = { ...LUNA, firmware: "1.1.7" };
    dial.nudgeBy(1);
    dial.commit();
    await vi.advanceTimersByTimeAsync(20);
    expect(cam.zoom).toBe(12);
  });

  it("does not guess where an unread zoom starts from", async () => {
    const cam = camera(undefined);
    const { wheel } = await connected();
    expect(wheel.known.value).toBe(false);
    expect(wheel.label.value).toBe("Unknown");
    wheel.onWheel(notch(-300));
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS * 2);
    expect(cam.writes).toEqual([]);
    wheel.jumpTo(3);
    await vi.advanceTimersByTimeAsync(20);
    expect(wheel.label.value).toBe("3x");
  });
});
