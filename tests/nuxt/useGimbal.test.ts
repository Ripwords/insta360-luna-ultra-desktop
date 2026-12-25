import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  GIMBAL_FAIL_MS,
  GIMBAL_MAX_IN_FLIGHT,
  GIMBAL_STOP_FRAMES,
  GIMBAL_TICK_MS,
} from "~/composables/useGimbal";
import {
  CODE_GIMBAL_CONTROL,
  encodeGimbalAction,
  encodeGimbalMove,
  GIMBAL_ACTION,
} from "~/utils/gimbal";
import { type CameraTransport, resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

type Command = Mock<CameraTransport["command"]>;

function setup(command: Command = vi.fn(async () => new Uint8Array(0))) {
  setCameraTransport(makeFakeTransport({ command }));
  return command;
}

/** Connected, with the viewfinder streaming: the only state the gimbal answers in. */
function streaming() {
  useState<string>("camera-status").value = "connected";
  useState<boolean>("liveview-active").value = true;
}

const bodies = (command: Command) =>
  command.mock.calls
    .filter(([code]) => code === CODE_GIMBAL_CONTROL)
    .map(([, body]) => Array.from(body as Uint8Array));

describe("useGimbal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    // Let any loop left running wind down before the next test
    useState("gimbal-vector").value = { pan: 0, tilt: 0 };
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 2));
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("sends nothing until the preview is running", async () => {
    const command = setup();
    useState<string>("camera-status").value = "connected";
    const gimbal = await mountComposable(() => useGimbal());

    gimbal.steer(50, 0);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 3);

    expect(gimbal.ready.value).toBe(false);
    expect(bodies(command)).toEqual([]);
  });

  it("resends the latest vector every tick, then stops with zero vectors", async () => {
    const command = setup();
    streaming();
    const gimbal = await mountComposable(() => useGimbal());

    gimbal.steer(60, 0);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 2);
    gimbal.steer(30, -20);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS);
    gimbal.release();
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 3));

    const move = Array.from(encodeGimbalMove(60, 0));
    const turn = Array.from(encodeGimbalMove(30, -20));
    const stop = Array.from(encodeGimbalMove(0, 0));
    const sent = bodies(command);
    expect(sent.slice(0, 3)).toEqual([move, move, move]);
    expect(sent[3]).toEqual(turn);
    expect(sent.slice(-GIMBAL_STOP_FRAMES)).toEqual(Array(GIMBAL_STOP_FRAMES).fill(stop));
    expect(sent.filter((body) => body.join() === stop.join())).toHaveLength(GIMBAL_STOP_FRAMES);
  });

  it("keeps sending past a slow reply, up to a cap, and always sends the stop", async () => {
    const replies: Array<() => void> = [];
    const command = setup(
      vi.fn<CameraTransport["command"]>(
        () =>
          new Promise<Uint8Array>((resolve) => {
            replies.push(() => resolve(new Uint8Array(0)));
          }),
      ),
    );
    streaming();
    const gimbal = await mountComposable(() => useGimbal());

    gimbal.steer(40, 0);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 6);
    expect(bodies(command)).toHaveLength(GIMBAL_MAX_IN_FLIGHT);

    // No reply has come back, and letting go must still stop the gimbal
    gimbal.release();
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 2));
    const stop = Array.from(encodeGimbalMove(0, 0));
    expect(bodies(command).slice(GIMBAL_MAX_IN_FLIGHT)).toEqual(
      Array(GIMBAL_STOP_FRAMES).fill(stop),
    );
    for (const reply of replies) reply();
  });

  it("lets go when the preview stops mid-gesture", async () => {
    const command = setup();
    streaming();
    const gimbal = await mountComposable(() => useGimbal());

    gimbal.steer(70, 0);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS);
    useState<boolean>("liveview-active").value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 3));

    expect(gimbal.vector.value).toEqual({ pan: 0, tilt: 0 });
    expect(bodies(command).at(-1)).toEqual(Array.from(encodeGimbalMove(0, 0)));
  });

  it("recenters and flips with one-shot actions", async () => {
    const command = setup();
    streaming();
    const gimbal = await mountComposable(() => useGimbal());

    await gimbal.recenter();
    await gimbal.flip();

    const sent = bodies(command);
    expect(sent).toContainEqual(Array.from(encodeGimbalAction(GIMBAL_ACTION.RECENTER)));
    expect(sent).toContainEqual(Array.from(encodeGimbalAction(GIMBAL_ACTION.FLIP)));
  });

  it("shrugs off a lost reply, and reports a second without any", async () => {
    setup(vi.fn<CameraTransport["command"]>(async () => Promise.reject("camera is not connected")));
    streaming();
    const gimbal = await mountComposable(() => useGimbal());

    gimbal.steer(50, 0);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 3);
    expect(gimbal.error.value).toBeNull();

    await vi.advanceTimersByTimeAsync(GIMBAL_FAIL_MS);
    expect(gimbal.error.value).toBe("camera is not connected");
  });

  describe("one owner at a time", () => {
    /** Tracking, as far as the gimbal is concerned: something that can be told to end. */
    async function withTracking(ends: () => Promise<boolean>) {
      const command = setup();
      streaming();
      const gimbal = await mountComposable(() => useGimbal());
      gimbal.registerOwner("tracking", ends);
      await gimbal.claim("tracking");
      return { command, gimbal };
    }

    it("ends the current owner once before handing over", async () => {
      const end = vi.fn(async () => true);
      const { gimbal } = await withTracking(end);
      expect(gimbal.owner.value).toBe("tracking");

      const claims = await Promise.all([gimbal.claim("manual"), gimbal.claim("manual")]);
      expect(claims).toEqual([true, true]);
      expect(end).toHaveBeenCalledTimes(1);
      expect(gimbal.owner.value).toBe("manual");
    });

    it("keeps the owner and says so when it does not let go", async () => {
      const { gimbal } = await withTracking(async () => false);
      expect(await gimbal.claim("manual")).toBe(false);
      expect(gimbal.owner.value).toBe("tracking");
      expect(gimbal.error.value).toContain("Tracking is still on");
    });

    it("only lets the owner yield", async () => {
      setup();
      streaming();
      const gimbal = await mountComposable(() => useGimbal());
      await gimbal.claim("manual");
      gimbal.yieldOwner("tracking");
      expect(gimbal.owner.value).toBe("manual");
      gimbal.yieldOwner("manual");
      expect(gimbal.owner.value).toBe("none");
    });

    it("drops a held input before tracking takes over", async () => {
      setup();
      streaming();
      const gimbal = await mountComposable(() => useGimbal());
      await gimbal.claim("manual");
      gimbal.steer(50, 0);
      const epoch = gimbal.inputEpoch.value;

      const claim = gimbal.claim("tracking");
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 2));
      expect(await claim).toBe(true);
      expect(gimbal.vector.value).toEqual({ pan: 0, tilt: 0 });
      expect(gimbal.inputEpoch.value).toBeGreaterThan(epoch);
    });

    it("ends tracking before a flip, and leaves the gimbal alone if it cannot", async () => {
      const flip = Array.from(encodeGimbalAction(GIMBAL_ACTION.FLIP));
      const ended = await withTracking(async () => true);
      await ended.gimbal.flip();
      expect(bodies(ended.command)).toContainEqual(flip);
      expect(ended.gimbal.owner.value).toBe("none");

      const refused = await withTracking(async () => false);
      await refused.gimbal.flip();
      expect(bodies(refused.command)).not.toContainEqual(flip);
    });

    it("explains why the gimbal mode is locked", async () => {
      const { gimbal } = await withTracking(async () => true);
      expect(gimbal.modeLock.value).toContain("tracking");
      gimbal.yieldOwner("tracking");
      expect(gimbal.modeLock.value).toBeNull();
    });
  });

  it("stops a held input before a recenter, and ignores steering until it is done", async () => {
    let answer = () => {};
    const command = setup(
      vi.fn<CameraTransport["command"]>(async (_code, body) => {
        if (
          Array.from(body).join() === Array.from(encodeGimbalAction(GIMBAL_ACTION.RECENTER)).join()
        ) {
          await new Promise<void>((resolve) => (answer = resolve));
        }
        return new Uint8Array(0);
      }),
    );
    streaming();
    const gimbal = await mountComposable(() => useGimbal());
    gimbal.steer(50, 0);
    const epoch = gimbal.inputEpoch.value;

    const done = gimbal.recenter();
    const twice = gimbal.recenter();
    expect(gimbal.inputEpoch.value).toBeGreaterThan(epoch);
    await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * (GIMBAL_STOP_FRAMES + 2));
    gimbal.steer(50, 0);
    expect(gimbal.vector.value).toEqual({ pan: 0, tilt: 0 });
    answer();
    await Promise.all([done, twice]);

    const recenter = Array.from(encodeGimbalAction(GIMBAL_ACTION.RECENTER));
    expect(bodies(command).filter((body) => body.join() === recenter.join())).toHaveLength(1);
    expect(bodies(command).at(-1)).toEqual(recenter);
    gimbal.steer(50, 0);
    expect(gimbal.vector.value.pan).toBe(50);
    gimbal.release();
  });

  describe("a programmed move", () => {
    async function moving() {
      const command = setup();
      streaming();
      const gimbal = await mountComposable(() => useGimbal());
      const ended = vi.fn(async () => {
        gimbal.release();
        await gimbal.settled();
        return true;
      });
      gimbal.registerOwner("move", ended);
      const claimed = gimbal.claim("move");
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS);
      expect(await claimed).toBe(true);
      return { command, gimbal, ended };
    }

    it("is asked for a new vector on every tick, and may stand still in between", async () => {
      const { command, gimbal } = await moving();
      const vectors = [
        { pan: 1, tilt: 0 },
        { pan: 0, tilt: 0 },
        { pan: 0, tilt: 0 },
        { pan: 2, tilt: 0 },
        null,
      ];
      const driver = vi.fn((_now: number) => vectors.shift() ?? null);
      gimbal.drive(driver);
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 12);

      expect(driver).toHaveBeenCalledTimes(5);
      expect(bodies(command)).toEqual(
        [
          [1, 0],
          [0, 0],
          [0, 0],
          [2, 0],
          [0, 0],
          [0, 0],
          [0, 0],
          [0, 0],
        ].map(([pan, tilt]) => Array.from(encodeGimbalMove(pan!, tilt!))),
      );
      expect(vi.getTimerCount()).toBe(0);
    });

    it("stands still before a hand takes over", async () => {
      const { command, gimbal, ended } = await moving();
      gimbal.drive(() => ({ pan: 40, tilt: 0 }));
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 3);

      const taken = gimbal.claim("manual").then((ok) => {
        expect(ok).toBe(true);
        return bodies(command).at(-1);
      });
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 6);

      expect(await taken).toEqual(Array.from(encodeGimbalMove(0, 0)));
      expect(ended).toHaveBeenCalledOnce();
      expect(gimbal.owner.value).toBe("manual");
    });

    it("ends before a recenter goes out", async () => {
      const { command, gimbal, ended } = await moving();
      gimbal.drive(() => ({ pan: 40, tilt: 0 }));
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 3);

      const done = gimbal.recenter();
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 8);
      await done;

      expect(ended).toHaveBeenCalledOnce();
      expect(bodies(command).slice(-2)).toEqual([
        Array.from(encodeGimbalMove(0, 0)),
        Array.from(encodeGimbalAction(GIMBAL_ACTION.RECENTER)),
      ]);
      expect(gimbal.owner.value).toBe("none");
    });

    it("stops the motors when the picture goes away", async () => {
      const { command, gimbal } = await moving();
      const driver = vi.fn(() => ({ pan: 40, tilt: 0 }));
      gimbal.drive(driver);
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 3);
      useState<boolean>("liveview-active").value = false;
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 6);

      expect(bodies(command).at(-1)).toEqual(Array.from(encodeGimbalMove(0, 0)));
      const asked = driver.mock.calls.length;
      await vi.advanceTimersByTimeAsync(GIMBAL_TICK_MS * 6);
      expect(driver).toHaveBeenCalledTimes(asked);
    });

    it("keeps the gimbal mode as it is", async () => {
      const { gimbal } = await moving();
      expect(gimbal.modeLock.value).toBe("Stop point-to-point to change how the gimbal moves.");
    });
  });
});
