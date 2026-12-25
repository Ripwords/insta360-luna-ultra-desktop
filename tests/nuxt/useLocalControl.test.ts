import { mockNuxtImport } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDesktopBridge, setDesktopBridge } from "~/utils/desktop";
import { CODE_GIMBAL_CONTROL } from "~/utils/gimbal";
import type { GimbalAngle } from "~/utils/gimbalAngle";
import { concatBytes, decodeRaw, encodeFloat32, readFloat32 } from "~/utils/protobuf";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { offerViewfinder } from "~/utils/viewfinderFrame";
import { makeFakeDesktop } from "../helpers/fakeDesktop";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const { capture } = vi.hoisted(() => {
  const capture = {
    phase: { value: "idle" },
    elapsed: { value: 0 },
    error: { value: null as string | null },
    busy: { value: false },
    isPhoto: { value: false },
    current: { value: { id: "video" } },
    modes: [{ id: "video" }, { id: "photo" }],
    start: vi.fn(async (): Promise<string | null> => {
      capture.phase.value = "recording";
      return null;
    }),
    stop: vi.fn(async (): Promise<string | null> => {
      capture.phase.value = "idle";
      return null;
    }),
    shoot: vi.fn(async (): Promise<string | null> => null),
    selectMode: vi.fn(async (id: string) => {
      capture.current.value = { id };
    }),
  };
  return { capture };
});
mockNuxtImport("useCameraCapture", () => () => capture);

const angleReply = ({ pan, tilt }: GimbalAngle) =>
  concatBytes([encodeFloat32(3, tilt), encodeFloat32(4, pan)]);

/** A gimbal that goes where it is told, except past `stop`. */
function gimbalCamera(from: GimbalAngle, { stop = Infinity, mute = false } = {}) {
  const at = { ...from };
  const goals: GimbalAngle[] = [];
  const command = vi.fn(async (code: number, body: Uint8Array) => {
    if (code !== CODE_GIMBAL_CONTROL) return new Uint8Array(0);
    if (mute) throw new Error("no reply");
    const fields = decodeRaw(body);
    const action = fields.find(({ field }) => field === 1)?.value;
    if (action === 5) {
      const angle = fields.find(({ field }) => field === 5)?.value as Uint8Array;
      const goal = { tilt: 0, pan: 0 };
      for (const { field, value } of decodeRaw(angle)) {
        const degrees = readFloat32(value as Uint8Array) ?? 0;
        if (field === 2) goal.tilt = degrees;
        if (field === 3) goal.pan = degrees;
      }
      goals.push(goal);
      at.pan = goal.pan;
      at.tilt = Math.min(goal.tilt, stop);
    }
    return action === 6 ? angleReply(at) : new Uint8Array(0);
  });
  setCameraTransport(makeFakeTransport({ command }));
  return { at, goals };
}

function showPreview() {
  useState<boolean>("liveview-active").value = true;
  useState<boolean>("liveview-has-frame").value = true;
}

async function host(overrides: Parameters<typeof makeFakeDesktop>[0] = {}, enabled = true) {
  useState("local-control-settings").value = { enabled, port: 18000 };
  const fake = makeFakeDesktop(overrides);
  setDesktopBridge(fake.desktop);
  const control = await mountComposable(() => {
    useLocalControlHost();
    return useLocalControl();
  });
  await vi.waitFor(() => expect(control.busy.value).toBe(false));
  await vi.waitFor(() =>
    expect(enabled ? fake.desktop.controlStart : fake.desktop.controlStop).toHaveBeenCalled(),
  );
  return { ...fake, control };
}

describe("local control", () => {
  beforeEach(() => {
    setCameraTransport(makeFakeTransport());
    useState<string>("camera-status").value = "connected";
  });

  afterEach(() => {
    resetDesktopBridge();
    resetCameraTransport();
    localStorage.clear();
    capture.phase.value = "idle";
    capture.error.value = null;
    capture.current.value = { id: "video" };
    vi.clearAllMocks();
    clearNuxtState(undefined, { reset: true });
  });

  it("stays off, and says so to the desktop app, until switched on", async () => {
    const { desktop, control } = await host({}, false);
    expect(desktop.controlStart).not.toHaveBeenCalled();
    await control.setEnabled(true);
    expect(desktop.controlStart).toHaveBeenCalledWith(18000);
    expect(control.runningPort.value).toBe(18000);
    expect(control.connection.value?.mcpUrl).toBe("http://127.0.0.1:18000/mcp");
    await control.setEnabled(false);
    expect(control.runningPort.value).toBeNull();
    expect(control.connection.value).toBeNull();
  });

  it("listens before the server starts", async () => {
    const order: string[] = [];
    await host({
      onControlRequest: vi.fn(async () => {
        order.push("listen");
        return () => {};
      }),
      controlStart: vi.fn(async () => {
        order.push("start");
      }),
    });
    expect(order).toEqual(["listen", "start"]);
  });

  it("shows why a port cannot be used, and keeps answering on the old one", async () => {
    const { control } = await host({
      controlStart: vi.fn(async (port: number) => {
        if (port === 18001) throw "Port 18001 is already used by another app.";
      }),
    });
    await control.setPort(18001);
    expect(control.error.value).toContain("already used");
    expect(control.runningPort.value).toBe(18000);
    await control.setPort(80);
    expect(control.error.value).toContain("1024");
    expect(control.port.value).toBe(18001);
  });

  it("starts and stops through the record button's own path", async () => {
    const { ask } = await host();
    expect(await ask({ kind: "recording", to: "toggle" })).toEqual({
      kind: "done",
      body: { recording: true },
    });
    await ask({ kind: "recording", to: "toggle" });
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(capture.stop).toHaveBeenCalledTimes(1);
  });

  it("passes on the reason a recording is refused", async () => {
    const { ask } = await host();
    capture.start.mockResolvedValueOnce("The card is full.");
    expect(await ask({ kind: "recording", to: "start" })).toEqual({
      kind: "refused",
      reason: "The card is full.",
    });
    capture.phase.value = "unknown";
    expect((await ask({ kind: "recording", to: "toggle" })).kind).toBe("refused");
  });

  it("refuses camera actions without a preview or a camera", async () => {
    const { ask } = await host();
    expect((await ask({ kind: "tracking", to: "toggle" })).kind).toBe("refused");
    useState<string>("camera-status").value = "idle";
    expect(await ask({ kind: "recording", to: "start" })).toEqual({
      kind: "refused",
      reason: "The camera is not connected. Connect it in the app first.",
    });
    expect(capture.start).not.toHaveBeenCalled();
  });

  it("reports unknown values as unknown, not zero", async () => {
    const { ask } = await host();
    capture.phase.value = "unknown";
    const answer = await ask({ kind: "status" });
    expect(answer).toMatchObject({
      kind: "done",
      body: { connected: true, recording: null, zoom: null, battery: null },
    });
  });

  it("answers even when the action throws", async () => {
    const { ask } = await host();
    capture.start.mockRejectedValueOnce(new Error("link lost"));
    expect((await ask({ kind: "recording", to: "start" })).kind).toBe("refused");
  });

  it("says so when the camera took a start but never began", async () => {
    const { ask } = await host();
    capture.start.mockImplementationOnce(async () => {
      capture.phase.value = "starting";
      setTimeout(() => {
        capture.phase.value = "idle";
        capture.error.value = "The camera did not start recording.";
      }, 20);
      return null;
    });
    expect(await ask({ kind: "recording", to: "start" })).toEqual({
      kind: "refused",
      reason: "The camera did not start recording.",
    });
  });

  it("takes photos and changes mode, or says why not", async () => {
    const { ask } = await host();
    expect((await ask({ kind: "takePhoto" })).kind).toBe("done");
    capture.shoot.mockResolvedValueOnce("Choose a photo mode to take a photo.");
    expect((await ask({ kind: "takePhoto" })).kind).toBe("refused");
    expect(await ask({ kind: "setMode", mode: "photo" })).toMatchObject({
      kind: "done",
      body: { mode: "photo" },
    });
    capture.selectMode.mockImplementationOnce(async () => {
      capture.error.value = "The camera is recording.";
    });
    expect(await ask({ kind: "setMode", mode: "video" })).toEqual({
      kind: "refused",
      reason: "The camera is recording.",
    });
    expect((await ask({ kind: "setMode", mode: "movie" })).kind).toBe("refused");
  });

  it("refuses a zoom outside the limits it reports", async () => {
    const { ask } = await host();
    const status = await ask({ kind: "status" });
    const { zoomMax } = status.kind === "done" ? status.body : {};
    const answer = await ask({ kind: "setZoom", zoom: Number(zoomMax) + 1 });
    expect(answer.kind === "refused" && answer.reason).toContain(String(zoomMax));
  });

  it("needs a preview to look or to turn the gimbal", async () => {
    const { ask } = await host();
    for (const action of [
      { kind: "look" },
      { kind: "recenterGimbal" },
      { kind: "flipGimbal" },
      { kind: "pointGimbal", pan: 1, tilt: null, relative: true },
      { kind: "tracking", to: "start" },
    ] as const) {
      const answer = await ask(action);
      expect(answer.kind === "refused" && answer.reason).toContain("Camera page");
    }
  });

  it("points the gimbal, waits for it, and lets go", async () => {
    const { at, goals } = gimbalCamera({ pan: 10, tilt: 5 });
    const { ask } = await host();
    showPreview();
    const answer = await ask({ kind: "pointGimbal", pan: 30, tilt: null, relative: true });
    expect(answer).toEqual({ kind: "done", body: { gimbalPan: 40, gimbalTilt: 5 } });
    expect(goals).toEqual([{ pan: 40, tilt: 5 }]);
    expect(at).toEqual({ pan: 40, tilt: 5 });
    expect(useState("gimbal-owner").value).toBe("none");
  });

  it("does not wrap a relative turn round past the stops", async () => {
    const { goals } = gimbalCamera({ pan: -160, tilt: 0 });
    const { ask } = await host();
    showPreview();
    for (const pan of [100, 150]) {
      const answer = await ask({ kind: "pointGimbal", pan, tilt: null, relative: true });
      expect(answer.kind === "refused" && answer.reason).toContain("cannot turn that far");
    }
    expect((await ask({ kind: "pointGimbal", pan: 0, tilt: 91, relative: false })).kind).toBe(
      "refused",
    );
    expect(goals).toEqual([]);
  });

  it("says where the gimbal stopped when it did not arrive", async () => {
    gimbalCamera({ pan: 0, tilt: 0 }, { stop: 20 });
    const { ask, desktop } = await host();
    showPreview();
    void ask({ kind: "pointGimbal", pan: null, tilt: 60, relative: false }).catch(() => {});
    await vi.waitFor(() => expect(desktop.controlAnswer).toHaveBeenCalled(), { timeout: 5000 });
    const [, answer] = vi.mocked(desktop.controlAnswer).mock.calls[0]!;
    expect(answer.kind === "refused" && answer.reason).toContain("tilt 20");
  });

  it("does not move a gimbal that will not say where it is", async () => {
    gimbalCamera({ pan: 0, tilt: 0 }, { mute: true });
    const { ask } = await host();
    showPreview();
    const answer = await ask({ kind: "pointGimbal", pan: 5, tilt: null, relative: false });
    expect(answer.kind === "refused" && answer.reason).toContain("did not say where");
  });

  it("leaves a camera move alone", async () => {
    const { goals } = gimbalCamera({ pan: 0, tilt: 0 });
    const { ask } = await host();
    showPreview();
    useState("gimbal-owner").value = "move";
    for (const action of [
      { kind: "pointGimbal", pan: 5, tilt: null, relative: false },
      { kind: "recenterGimbal" },
      { kind: "tracking", to: "start" },
    ] as const) {
      const answer = await ask(action);
      expect(answer.kind === "refused" && answer.reason).toContain("Point-to-point is running");
    }
    expect(goals).toEqual([]);
  });

  it("sends the picture on screen, and says when it may not be copied", async () => {
    const { ask } = await host();
    showPreview();
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1024;
    const withdraw = offerViewfinder(() => canvas);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/jpeg;base64,AAAA");
    expect(await ask({ kind: "look" })).toEqual({
      kind: "done",
      body: {},
      image: { data: "AAAA", mimeType: "image/jpeg" },
    });
    expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 1024, 512);
    encode.mockImplementation(() => {
      throw new DOMException("tainted", "SecurityError");
    });
    const tainted = await ask({ kind: "look" });
    expect(tainted.kind === "refused" && tainted.reason).toContain("not copied");
    withdraw();
    expect((await ask({ kind: "look" })).kind).toBe("refused");
    vi.restoreAllMocks();
  });

  it("does nothing without a desktop app", async () => {
    const { desktop } = makeFakeDesktop({ available: false });
    setDesktopBridge(desktop);
    await mountComposable(() => useLocalControlHost());
    expect(desktop.onControlRequest).not.toHaveBeenCalled();
  });
});
