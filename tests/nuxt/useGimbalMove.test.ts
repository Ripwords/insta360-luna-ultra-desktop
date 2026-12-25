import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CODE_GIMBAL_CONTROL, encodeGimbalMove } from "~/utils/gimbal";
import type { GimbalAngle } from "~/utils/gimbalAngle";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "~/utils/lunaProto";
import { concatBytes, decodeRaw, encodeFloat32, readFloat32, zigzagDecode } from "~/utils/protobuf";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { simulateGimbal } from "../helpers/simulatedGimbal";
import { mountComposable } from "./harness";

const EMPTY = new Uint8Array(0);
const STOP = Array.from(encodeGimbalMove(0, 0));
const STEP_MS = 5;
/** Joystick units from one tick to the next. A push from rest used to be 25. */
const MAX_STEP = 3;
/** Degrees per second, per second. */
const MAX_JOLT = 45;

const fields = (body: Uint8Array) =>
  new Map(decodeRaw(body).map(({ field, value }) => [field, value]));

function unitsOf(body: number[]): GimbalAngle {
  const axes = fields(fields(Uint8Array.from(body)).get(2) as Uint8Array);
  const axis = (field: number) => zigzagDecode(Number(axes.get(field) ?? 0));
  return { pan: axis(2), tilt: axis(1) };
}

/** A camera on a gimbal, which can be told to misbehave. */
function camera(gain: GimbalAngle = { pan: 0.6, tilt: 0.55 }) {
  const head = simulateGimbal({ gain, delay: 0, blocked: (): boolean => cam.held });
  const cam = {
    head,
    zoom: 1,
    zooms: [] as number[],
    recording: false,
    /** In the order they came: "start", "stop", "go" and "stick". */
    log: [] as string[],
    moves: [] as number[][],
    answers: true,
    startsRecording: true,
    held: false,
    count: (what: string) => cam.log.filter((entry) => entry === what).length,
  };
  const float = (value: number | Uint8Array | undefined) =>
    value instanceof Uint8Array ? (readFloat32(value) ?? 0) : 0;

  function gimbal(body: Uint8Array): Uint8Array {
    const request = fields(body);
    if (request.get(1) === 1) {
      const axes = fields(request.get(2) as Uint8Array);
      const axis = (field: number) => zigzagDecode(Number(axes.get(field) ?? 0));
      if (axes.size) cam.log.push("stick");
      cam.moves.push(Array.from(body));
      head.command(axis(2), axis(1));
    }
    if (request.get(1) === 5) {
      const axes = fields(request.get(5) as Uint8Array);
      cam.log.push("go");
      head.angle.pan = float(axes.get(3));
      head.angle.tilt = float(axes.get(2));
    }
    if (request.get(1) !== 6) return EMPTY;
    if (!cam.answers) throw new Error("timed out");
    const { pan, tilt } = head.angle;
    return concatBytes([encodeFloat32(3, tilt), encodeFloat32(4, pan)]);
  }

  async function command(code: number, body: Uint8Array): Promise<Uint8Array> {
    await new Promise((resolve) => setTimeout(resolve, 10));
    switch (code) {
      case CODE_GIMBAL_CONTROL:
        return gimbal(body);
      case 4:
        cam.log.push("start");
        cam.recording = cam.startsRecording;
        return EMPTY;
      case 5:
        cam.log.push("stop");
        cam.recording = false;
        return EMPTY;
      case 8:
        return encodeMessage(MSG.GetOptionsResp, {
          option_types: decodeMessage(MSG.GetOptions, body).option_types as string[],
          value: { video_sub_mode: "VIDEO_NORMAL", photo_sub_mode: "PHOTO_NONE" },
        });
      case 9: {
        const request = decodeMessage(MSG.SetPhotographyOptions, body);
        const value = (request.value as ProtoObject | undefined)?.zoom_scale;
        if (value !== undefined) {
          cam.zoom = Number(value);
          cam.zooms.push(cam.zoom);
        }
        return encodeMessage(MSG.SetPhotographyOptionsResp, {
          success_types: request.option_types as string[],
        });
      }
      case 10:
        return encodeMessage(MSG.GetPhotographyOptionsResp, {
          option_types: decodeMessage(MSG.GetPhotographyOptions, body).option_types as string[],
          value: { zoom_scale: cam.zoom },
        });
      case 15:
        return encodeMessage(MSG.GetCurrentCaptureStatusResp, {
          status: { state: cam.recording ? "NORMAL_CAPTURE" : "NOT_CAPTURE", capture_time: 1 },
        });
      default:
        return EMPTY;
    }
  }
  setCameraTransport(makeFakeTransport({ command }));
  return cam;
}
type Camera = ReturnType<typeof camera>;

let cam: Camera;
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= STEP_MS) {
    cam.head.advance(STEP_MS);
    await vi.advanceTimersByTimeAsync(STEP_MS);
  }
}
async function until(done: () => boolean, limit = 40_000) {
  for (let left = limit; left > 0; left -= STEP_MS) {
    if (done()) return;
    await pass(STEP_MS);
  }
  throw new Error("It never got there");
}

async function setup(gain?: GimbalAngle) {
  cam = camera(gain);
  useState<string>("camera-status").value = "connected";
  useState<boolean>("liveview-active").value = true;
  const all = await mountComposable(() => ({
    move: useGimbalMove(),
    gimbal: useGimbal(),
    capture: useCameraCapture(),
    settings: useCameraSettings(),
  }));
  void all.settings.load();
  await pass(500);
  return all;
}

async function aim(pan: number, tilt: number, zoom = 1) {
  cam.head.angle.pan = pan;
  cam.head.angle.tilt = tilt;
  cam.zoom = zoom;
  void useNuxtApp().runWithContext(() => useCameraSettings().readZoomAndMode());
  await pass(200);
}

/** A on the left, B on the right, 6 seconds apart. */
async function framed(gain?: GimbalAngle) {
  const all = await setup(gain);
  await aim(-20, 5);
  void all.move.markA();
  await pass(100);
  await aim(20, -5);
  void all.move.markB();
  await pass(100);
  all.move.seconds.value = 6;
  return all;
}

describe("useGimbalMove", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    useState("camera-status").value = "disconnected";
    await pass(1000);
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("starts with nothing set and does nothing until both ends are", async () => {
    const { move } = await setup();
    expect(move.a.value).toBeNull();
    expect(move.b.value).toBeNull();
    await move.tryMove();
    expect(move.state.value).toEqual({ at: "idle" });
  });

  it("takes A and B from where the camera points", async () => {
    const { move } = await framed();
    expect(move.a.value).toMatchObject({ pan: -20, tilt: 5 });
    expect(move.b.value).toMatchObject({ pan: 20, tilt: -5 });
  });

  it("forgets the learned speed when the camera reports a different joystick speed", async () => {
    const {
      move,
      settings: { settings },
    } = await framed();
    const speed = (value: number) => {
      settings.value = { ...settings.value, gimbal_options: { gimbal_rc_speed: value } };
    };
    speed(2);
    void move.tryMove();
    await until(() => move.state.value.at === "moving");
    const gain = useState("gimbal-move-gain");
    expect(gain.value).not.toBeNull();
    await pass(1000);
    speed(3);
    expect(gain.value).toBeNull();
    await until(() => !move.active.value);
    expect(gain.value).toBeNull();
  });

  it("forgets the speed after straying far off the path even if it catches up", async () => {
    const { move } = await framed();
    void move.tryMove();
    await until(() => move.state.value.at === "moving");
    await pass(2000);
    cam.held = true;
    await pass(360);
    cam.held = false;
    await until(() => !move.active.value);
    expect(move.state.value.at).toBe("done");
    expect(useState("gimbal-move-gain").value).toBeNull();
  });

  it("replaces a point that is set again", async () => {
    const { move } = await framed();
    await aim(-30, 0);
    void move.markA();
    await pass(100);
    expect(move.a.value).toMatchObject({ pan: -30, tilt: 0 });
    expect(move.state.value).toEqual({ at: "marked", end: "a", again: true });
  });

  it("does not take the same picture twice", async () => {
    const { move } = await framed();
    await aim(-20, 5);
    void move.markB();
    await pass(100);
    expect(move.state.value).toEqual({
      at: "unchanged",
      reason: "B was not changed. It would be the same picture as A, so aim somewhere else first.",
    });
    expect(move.b.value).toMatchObject({ pan: 20 });
  });

  it("says so when the camera does not tell where it points", async () => {
    const { move } = await setup();
    cam.answers = false;
    void move.markA();
    await pass(100);
    expect(move.a.value).toBeNull();
    expect(move.state.value).toMatchObject({ at: "failed" });
  });

  it("tries the move from A to B without recording, in the time that was asked for", async () => {
    const { move, gimbal } = await framed();
    void move.tryMove();
    await until(() => move.state.value.at === "moving");
    expect(cam.head.angle.pan).toBeCloseTo(-20, 0);
    const from = Date.now();
    await until(() => !move.active.value);

    expect(move.state.value).toEqual({ at: "done", recorded: false });
    expect(Date.now() - from).toBeGreaterThanOrEqual(6000);
    expect(Date.now() - from).toBeLessThan(7000);
    expect(cam.head.angle.pan).toBeCloseTo(20, 0);
    expect(cam.head.angle.tilt).toBeCloseTo(-5, 0);
    expect(cam.moves.at(-1)).toEqual(STOP);
    expect(cam.count("start")).toBe(0);
    expect(gimbal.owner.value).toBe("none");
  });

  it("records around the move, with the head still at both ends", async () => {
    const { move, capture } = await framed();
    void move.recordMove();
    await until(() => cam.log.includes("start"));
    expect(cam.head.angle.pan).toBeCloseTo(-20, 0);
    cam.log.length = 0;
    await until(() => move.state.value.at === "moving");
    expect(capture.recording.value).toBe(true);
    await pass(900);
    expect(cam.count("stick")).toBe(0);
    await until(() => cam.log.includes("stop"));
    expect(cam.moves.at(-1)).toEqual(STOP);
    await until(() => !move.active.value);

    expect(move.state.value).toEqual({ at: "done", recorded: true });
    expect(cam.recording).toBe(false);
  });

  it("learns the speed of a much slower gimbal and refuses what it cannot do", async () => {
    const { move } = await framed({ pan: 0.0688, tilt: 0.0688 });
    void move.recordMove();
    await until(() => move.state.value.at === "failed");
    const needed = move.seconds.value;
    expect(move.state.value).toEqual({
      at: "failed",
      reason: `This gimbal needs at least ${needed} seconds for this move. The time is set to that now.`,
    });
    const slow = { pan: 0.0688, tilt: 0.0688 };
    const real = shortestSeconds(move.a.value!, move.b.value!, slow);
    expect(Math.abs(needed - real)).toBeLessThan(1.5);
    expect(cam.count("start")).toBe(0);

    void move.tryMove();
    await until(() => !move.active.value);
    expect(move.state.value).toEqual({ at: "done", recorded: false });
    expect(cam.head.angle.pan).toBeCloseTo(20, 0);
  });

  it("goes back to look at A, with its zoom", async () => {
    const { move } = await framed();
    await aim(40, 0, 3);
    void move.look("a");
    await until(() => !move.active.value);
    expect(move.state.value).toEqual({ at: "idle" });
    expect(cam.head.angle.pan).toBeCloseTo(-20, 0);
    expect(cam.zoom).toBe(1);
  });

  it("previews A to B with the chosen timing, pan and zoom without recording", async () => {
    const { move } = await framed();
    await aim(20, -5, 4);
    void move.markB();
    await pass(100);
    await aim(-20, 5);
    move.curve.value = "Slow finish";
    void move.look("b");
    await until(() => move.state.value.at === "moving");
    expect(move.state.value).toMatchObject({ preview: "b", ms: 6000 });
    await pass(3000);
    const halfway = ease(0.5, "Slow finish").s;
    expect(Math.abs(cam.head.angle.pan - (-20 + 40 * halfway))).toBeLessThan(0.8);
    expect(Math.abs(cam.zoom - zoomAt(1, 4, halfway))).toBeLessThan(0.12);
    await pass(2950);
    expect(move.state.value.at).toBe("moving");
    await until(() => !move.active.value, 500);
    expect(move.here.value).toBe("b");
    expect(cam.head.angle.pan).toBeCloseTo(20, 0);
    expect(cam.zoom).toBe(4);
    expect(cam.count("start")).toBe(0);
  });

  it.each(["Smooth", "Slow start"] as const)(
    "keeps zoom and pan on the chosen %s curve",
    async (curve) => {
      const { move } = await setup();
      await aim(-20, 0, 1);
      void move.markA();
      await pass(100);
      await aim(20, 0, 4);
      void move.markB();
      await pass(100);
      expect(move.zooms.value).toBe(true);
      move.seconds.value = 6;
      move.curve.value = curve;
      void move.tryMove();
      // Another view changing its choice while preparing must not reshape this take.
      move.curve.value = "Slow finish";
      await until(() => move.state.value.at === "moving");
      cam.zooms.length = 0;
      await pass(3000);
      const halfway = ease(0.5, curve).s;
      expect(Math.abs(cam.head.angle.pan - (-20 + 40 * halfway))).toBeLessThan(0.8);
      // Zoom writes can be a tick behind the head.
      expect(Math.abs(cam.zoom - zoomAt(1, 4, halfway))).toBeLessThan(0.12);
      await until(() => !move.active.value);
      await pass(300);

      const steps = cam.zooms.slice(1).map((zoom, i) => zoom / cam.zooms[i]!);
      expect(Math.min(...steps)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...steps)).toBeLessThan(1.06);
      expect(cam.zoom).toBe(4);
      expect(useState("camera-zoom-pending").value).toBeNull();
    },
  );

  describe.each([0.0688, 0.25, 0.6, 1.2])("on a gimbal that turns %s degrees per unit", (speed) => {
    /** Every speed that was asked for and every speed the head had, from the press on. */
    async function watched(press: () => void, over: () => boolean) {
      const asked: { at: number; pan: number; tilt: number }[] = [{ at: 0, pan: 0, tilt: 0 }];
      const turned: number[] = [];
      let read = cam.moves.length;
      press();
      for (let t = 0; t < 120_000 && !over(); t += STEP_MS) {
        await pass(STEP_MS);
        for (; read < cam.moves.length; read++) asked.push({ at: t, ...unitsOf(cam.moves[read]!) });
        turned.push(Math.hypot(cam.head.rate.pan, cam.head.rate.tilt));
      }
      const steps = asked
        .slice(1)
        .map(({ pan, tilt }, i) =>
          Math.max(Math.abs(pan - asked[i]!.pan), Math.abs(tilt - asked[i]!.tilt)),
        );
      const jolts = turned.slice(8).map((rate, i) => Math.abs(rate - turned[i]!) / 0.04);
      return { step: Math.max(...steps), jolt: Math.max(...jolts) };
    }

    const starts: [string, number, number][] = [
      ["at B", 20, -5],
      ["at A", -20, 5],
      ["near A", -18.5, 5],
      ["far from both", 110, 30],
    ];
    it.each(starts)("starts and stops softly from the press on, %s", async (_, pan, tilt) => {
      const { move } = await framed({ pan: speed, tilt: speed });
      move.seconds.value = 20;
      await aim(pan, tilt);
      const first = await watched(
        () => void move.tryMove(),
        () => !move.active.value,
      );
      expect(move.state.value).toEqual({ at: "done", recorded: false });
      expect(cam.head.angle.pan).toBeCloseTo(20, 0);
      const second = await watched(
        () => void move.recordMove(),
        () => !move.active.value,
      );
      expect(move.state.value).toEqual({ at: "done", recorded: true });
      for (const { step, jolt } of [first, second]) {
        expect.soft(step).toBeLessThanOrEqual(MAX_STEP);
        expect.soft(jolt).toBeLessThan(MAX_JOLT);
      }
      expect(cam.count("go")).toBe(0);
    });
  });

  describe("ending early", () => {
    async function filming() {
      const all = await framed();
      void all.move.recordMove();
      await until(() => all.move.state.value.at === "moving");
      await pass(3000);
      cam.log.length = 0;
      return all;
    }

    it("Stop ends the motors first and then the recording", async () => {
      const { move } = await filming();
      void move.stop();
      await pass(200);
      expect(cam.moves.at(-1)).toEqual(STOP);
      await until(() => !move.active.value);
      expect(move.state.value).toEqual({ at: "stopped" });
      expect(cam.recording).toBe(false);
      expect(cam.count("stop")).toBe(1);
    });

    it("a hand on the stick takes over once the motors are still", async () => {
      const { move, gimbal } = await filming();
      const taken = gimbal.claim("manual");
      await pass(300);
      expect(await taken).toBe(true);
      expect(cam.moves.at(-1)).toEqual(STOP);
      gimbal.steer(30, 0);
      await until(() => !move.active.value);
      expect(gimbal.owner.value).toBe("manual");
      expect(gimbal.vector.value).toEqual({ pan: 30, tilt: 0 });
      expect(cam.recording).toBe(false);
      gimbal.release();
    });

    it("a camera that no longer answers stops the motors and the recording", async () => {
      const { move } = await filming();
      cam.answers = false;
      await pass(700);
      expect(cam.moves.at(-1)).toEqual(STOP);
      await until(() => !move.active.value);
      expect(move.state.value).toEqual({
        at: "failed",
        reason: "The camera stopped saying where it points, so the move was stopped.",
      });
      expect(cam.recording).toBe(false);
    });

    it("a head that is held gives up and says so", async () => {
      const { move } = await filming();
      cam.held = true;
      await until(() => !move.active.value);
      expect(useState("gimbal-move-gain").value).toBeNull();
      expect(move.state.value).toMatchObject({ at: "failed" });
      expect(cam.moves.at(-1)).toEqual(STOP);
      expect(cam.recording).toBe(false);
    });

    it("a picture that goes away ends the move and the recording", async () => {
      const { move } = await filming();
      useState<boolean>("liveview-active").value = false;
      await until(() => !move.active.value);
      expect(move.state.value).toEqual({
        at: "failed",
        reason: "The picture stopped, so the move stopped too.",
      });
      expect(cam.moves.at(-1)).toEqual(STOP);
      expect(cam.recording).toBe(false);
    });

    it("a recording that ends by itself ends the move, and nothing is stopped twice", async () => {
      const { move } = await filming();
      cam.recording = false;
      await until(() => !move.active.value);
      expect(move.state.value).toEqual({
        at: "failed",
        reason: "The recording ended, so the move was stopped.",
      });
      expect(cam.count("stop")).toBe(0);
    });

    it("a stop while the recording is still starting does not leave it running", async () => {
      const { move } = await framed();
      void move.recordMove();
      await until(() => cam.log.includes("start"));
      void move.stop();
      await until(() => !move.active.value);
      expect(cam.recording).toBe(false);
      expect(move.state.value).toEqual({ at: "stopped" });
    });

    it("a lost connection forgets both ends", async () => {
      const { move } = await filming();
      useState("camera-status").value = "disconnected";
      await pass(500);
      expect(move.a.value).toBeNull();
      expect(move.b.value).toBeNull();
      expect(move.state.value).toEqual({ at: "idle" });
    });
  });

  it("does not move when the recording does not start", async () => {
    const { move } = await framed();
    cam.startsRecording = false;
    void move.recordMove();
    await until(() => move.state.value.at === "failed");
    expect(move.state.value).toEqual({
      at: "failed",
      reason: "The camera did not start recording.",
    });
    expect(cam.head.angle.pan).toBeCloseTo(-20, 0);
  });

  it("does not record in a photo mode, and says why before anything turns", async () => {
    const { move } = await framed();
    useState("camera-capture-mode").value = "photo";
    cam.log.length = 0;
    await move.recordMove();
    expect(move.state.value).toEqual({
      at: "failed",
      reason: "Choose a video mode before recording.",
    });
    expect(cam.log).toEqual([]);
  });

  it("leaves a recording alone that it did not start", async () => {
    const { move } = await framed();
    cam.recording = true;
    await pass(1500);
    void move.tryMove();
    await until(() => !move.active.value);
    expect(move.state.value).toEqual({ at: "done", recorded: false });
    expect(cam.recording).toBe(true);
    expect(cam.count("stop")).toBe(0);
  });
});
