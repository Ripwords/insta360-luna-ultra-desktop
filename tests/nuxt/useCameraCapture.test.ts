import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_LIMIT_MS, POLL_MS, REPEAT_GUARD_MS } from "~/composables/useCameraCapture";
import { SETTLE_LIMIT_MS } from "~/composables/useCameraSettings";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const EMPTY = new Uint8Array(0);

/** A camera that starts, stops and changes mode, and can be told to misbehave. */
function camera() {
  const sent: number[] = [];
  const cam = {
    sent,
    writes: [] as ProtoObject[],
    state: "NOT_CAPTURE",
    seconds: 0,
    startsAs: "NORMAL_CAPTURE",
    silent: false,
    refuse: new Set<string>(),
    device: { video_sub_mode: "VIDEO_NORMAL", photo_sub_mode: "PHOTO_NONE" } as ProtoObject,
    photography: {} as ProtoObject,
    hold: null as Promise<void> | null,
    polls: () => sent.filter((code) => code === 15).length,
    commands: () => sent.filter((code) => [3, 4, 5, 22, 23].includes(code)),
  };
  const command = async (code: number, body: Uint8Array) => {
    sent.push(code);
    switch (code) {
      case 4:
      case 22:
        cam.state = cam.startsAs;
        return EMPTY;
      case 5:
      case 23:
        cam.state = "NOT_CAPTURE";
        return EMPTY;
      case 7: {
        const request = decodeMessage(MSG.SetOptions, body);
        const types = (request.option_types as string[]).filter((type) => !cam.refuse.has(type));
        if (types[0] === "VIDEO_SUB_MODE") {
          const value = request.value as ProtoObject | undefined;
          cam.device = {
            video_sub_mode: value?.video_sub_mode ?? "VIDEO_NORMAL",
            photo_sub_mode: "PHOTO_NONE",
          };
        }
        if (types[0] === "PHOTO_SUB_MODE") {
          const value = request.value as ProtoObject | undefined;
          cam.device = {
            video_sub_mode: "VIDEO_NONE",
            photo_sub_mode: value?.photo_sub_mode ?? "PHOTO_SINGLE",
          };
        }
        return types.length ? encodeMessage(MSG.SetOptionsResp, { option_types: types }) : EMPTY;
      }
      case 8:
        return encodeMessage(MSG.GetOptionsResp, {
          option_types: decodeMessage(MSG.GetOptions, body).option_types as string[],
          value: cam.device,
        });
      case 9: {
        const request = decodeMessage(MSG.SetPhotographyOptions, body);
        cam.writes.push(request);
        const types = (request.option_types as string[]).filter((type) => !cam.refuse.has(type));
        return types.length
          ? encodeMessage(MSG.SetPhotographyOptionsResp, { success_types: types })
          : EMPTY;
      }
      case 10:
        return encodeMessage(MSG.GetPhotographyOptionsResp, {
          option_types: decodeMessage(MSG.GetPhotographyOptions, body).option_types as string[],
          value: cam.photography,
        });
      case 15: {
        // What the camera saw when it was asked, however late the answer arrives
        const { state, seconds } = cam;
        if (cam.hold) await cam.hold;
        return cam.silent
          ? EMPTY
          : encodeMessage(MSG.GetCurrentCaptureStatusResp, {
              status: { state, capture_time: seconds },
            });
      }
      default:
        return EMPTY;
    }
  };
  setCameraTransport(makeFakeTransport({ command: vi.fn(command) }));
  return cam;
}

async function connected() {
  useState<string>("camera-status").value = "connected";
  const capture = await mountComposable(() => useCameraCapture());
  await vi.advanceTimersByTimeAsync(10);
  return capture;
}

describe("useCameraCapture", () => {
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

  it("shows starting until the camera confirms, then stops what it started", async () => {
    const cam = camera();
    const capture = await connected();
    expect(capture.phase.value).toBe("idle");
    cam.startsAs = "NOT_CAPTURE";
    expect(await capture.start()).toBeNull();
    expect(capture.phase.value).toBe("starting");
    expect(capture.locked.value).toBe(true);
    cam.state = "NORMAL_CAPTURE";
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.phase.value).toBe("recording");
    expect(await capture.stop()).toBeNull();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.phase.value).toBe("idle");
    expect(cam.commands()).toEqual([4, 5]);
  });

  it("gives up on a start the camera never confirms", async () => {
    const cam = camera();
    const capture = await connected();
    cam.startsAs = "NOT_CAPTURE";
    await capture.start();
    await vi.advanceTimersByTimeAsync(CONFIRM_LIMIT_MS + POLL_MS);
    expect(capture.phase.value).toBe("idle");
    expect(capture.error.value).toBe("The camera did not start recording.");
  });

  it("sends the timelapse stop whatever the strip says", async () => {
    const cam = camera();
    const capture = await connected();
    await capture.selectMode("timelapse");
    await capture.trigger();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    await capture.selectMode("photo");
    expect(capture.modeId.value).toBe("timelapse");
    capture.modeId.value = "photo";
    await capture.trigger();
    expect(cam.commands()).toEqual([22, 23]);
  });

  it("can stop a recording it joined", async () => {
    const cam = camera();
    cam.state = "TIMELAPSE_CAPTURE";
    const capture = await connected();
    expect(capture.canStop.value).toBe(true);
    expect(capture.canStart.value).toBe(false);
    await capture.stop();
    expect(cam.commands()).toEqual([23]);
  });

  it("keeps a running capture through empty replies and says they are missing", async () => {
    const cam = camera();
    const capture = await connected();
    await capture.start();
    cam.seconds = 4;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    cam.silent = true;
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(capture.phase.value).toBe("recording");
    expect(capture.elapsedLabel.value).toBe("00:04");
    expect(capture.stale.value).toBe(true);
    expect(capture.canStop.value).toBe(true);
    cam.silent = false;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.stale.value).toBe(false);
  });

  it("still starts and stops on a camera that never reports its status", async () => {
    const cam = camera();
    cam.silent = true;
    const capture = await connected();
    expect(capture.phase.value).toBe("unknown");
    expect(await capture.start()).toBeNull();
    await vi.advanceTimersByTimeAsync(CONFIRM_LIMIT_MS + POLL_MS);
    expect(capture.canStop.value).toBe(true);
    expect(capture.canStart.value).toBe(false);
    expect(await capture.stop()).toBeNull();
    await vi.advanceTimersByTimeAsync(CONFIRM_LIMIT_MS + POLL_MS);
    expect(capture.canStart.value).toBe(true);
    expect(cam.commands()).toEqual([4, 5]);
  });

  it("ignores a status that was asked for before the start", async () => {
    const cam = camera();
    const capture = await connected();
    let release = () => {};
    cam.hold = new Promise<void>((resolve) => (release = resolve));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    const start = capture.start();
    cam.hold = null;
    await vi.advanceTimersByTimeAsync(0);
    release();
    await start;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.phase.value).toBe("recording");
  });

  it("polls once however many places show the state, and never overlaps", async () => {
    const cam = camera();
    useState<string>("camera-status").value = "connected";
    await mountComposable(() => [useCameraCapture(), useCameraCapture(), useCameraCapture()]);
    await vi.advanceTimersByTimeAsync(10);
    const before = cam.polls();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(cam.polls() - before).toBeLessThanOrEqual(3);
    expect(cam.polls()).toBeGreaterThan(before);
    cam.hold = new Promise<void>(() => {});
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    const held = cam.polls();
    await vi.advanceTimersByTimeAsync(POLL_MS * 5);
    expect(cam.polls()).toBe(held);
  });

  it("takes a double activation as one", async () => {
    const cam = camera();
    const capture = await connected();
    await capture.trigger();
    await vi.advanceTimersByTimeAsync(50);
    expect(capture.phase.value).toBe("recording");
    await capture.trigger();
    expect(cam.commands()).toEqual([4]);
    await vi.advanceTimersByTimeAsync(REPEAT_GUARD_MS);
    await capture.trigger();
    expect(cam.commands()).toEqual([4, 5]);
  });

  it("does not call a self-timer a recording, and takes no second shot during it", async () => {
    const cam = camera();
    cam.device = { video_sub_mode: "VIDEO_NONE", photo_sub_mode: "PHOTO_SINGLE" };
    cam.state = "SELF_TIMER_SHOOTING";
    cam.seconds = 2;
    const capture = await connected();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.modeId.value).toBe("photo");
    expect(capture.phase.value).toBe("timed");
    expect(capture.recording.value).toBe(false);
    expect(capture.canStop.value).toBe(false);
    await capture.trigger();
    await capture.selectMode("video");
    expect(cam.commands()).toEqual([]);
    expect(capture.modeId.value).toBe("photo");
  });

  it("blocks a start for the reason given, and never a stop", async () => {
    const cam = camera();
    const capture = await connected();
    capture.startBlock.value = "Storage is full";
    expect(capture.canStart.value).toBe(false);
    expect(await capture.start()).toBe("Storage is full");
    capture.startBlock.value = null;
    await capture.start();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    capture.startBlock.value = "Storage is full";
    expect(await capture.stop()).toBeNull();
    expect(cam.commands()).toEqual([4, 5]);
  });

  it("refuses to record from a photo mode in plain words", async () => {
    const cam = camera();
    cam.device = { video_sub_mode: "VIDEO_NONE", photo_sub_mode: "PHOTO_SINGLE" };
    const capture = await connected();
    expect(await capture.start()).toBe("Choose a video mode before recording.");
    expect(await capture.stop()).toBe("Nothing is recording.");
    expect(cam.commands()).toEqual([]);
  });

  it("says when a photo was taken", async () => {
    const cam = camera();
    cam.device = { video_sub_mode: "VIDEO_NONE", photo_sub_mode: "PHOTO_SINGLE" };
    const capture = await connected();
    expect(await capture.shoot()).toBeNull();
    expect(cam.commands()).toHaveLength(1);
  });

  it("refuses a photo from a video mode in plain words", async () => {
    const cam = camera();
    const capture = await connected();
    expect(await capture.shoot()).toBe("Choose a photo mode to take a photo.");
    expect(cam.commands()).toEqual([]);
  });

  it("stays in its mode, and leaves the look alone, when the camera refuses a new one", async () => {
    const cam = camera();
    const capture = await connected();
    cam.refuse.add("VIDEO_SUB_MODE");
    await capture.selectMode("timeshift");
    expect(capture.modeId.value).toBe("video");
    expect(capture.error.value).toBe(
      "The camera did not switch to TimeShift. It is still in Video.",
    );
    expect(cam.writes).toEqual([]);
  });

  it("does nothing for the mode it is already in", async () => {
    const cam = camera();
    const capture = await connected();
    await capture.selectMode("pure");
    const sent = cam.sent.length;
    await capture.selectMode("pure");
    expect(cam.sent.length).toBe(sent);
  });

  it("resets the look before reading the new mode's settings", async () => {
    const cam = camera();
    const capture = await connected();
    cam.sent.length = 0;
    await capture.selectMode("timelapse");
    expect(capture.modeId.value).toBe("timelapse");
    expect(cam.sent.indexOf(9)).toBeLessThan(cam.sent.indexOf(10));
    expect(cam.writes[0]).toMatchObject({ function_mode: "FUNCTION_MODE_MOBILE_TIMELAPSE" });
  });

  it("says so when the camera keeps its old look", async () => {
    const cam = camera();
    const capture = await connected();
    cam.refuse.add("COLOR_MODE");
    await capture.selectMode("pure");
    expect(capture.modeId.value).toBe("pure");
    expect(capture.error.value).toContain("Standard");
  });

  it("forgets the capture when the connection ends", async () => {
    const cam = camera();
    const capture = await connected();
    await capture.start();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    useState<string>("camera-status").value = "disconnected";
    await vi.advanceTimersByTimeAsync(0);
    expect(capture.phase.value).toBe("unknown");
    expect(capture.recording.value).toBe(false);
    cam.state = "NORMAL_CAPTURE";
    useState<string>("camera-status").value = "connected";
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(capture.canStop.value).toBe(true);
  });
});
