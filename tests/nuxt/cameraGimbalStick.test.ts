import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import CameraGimbalStick from "~/components/CameraGimbalStick.vue";
import type { FocusMark } from "~/composables/useTapFocus";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

vi.mock("@vueuse/core", async (original) => ({
  ...(await original<typeof import("@vueuse/core")>()),
  useElementSize: () => ({ width: ref(1000), height: ref(500) }),
}));

const CANCEL = 238;
const FOCUS = 9;
const TRACK = 237;
const AUTO_TRACK = 246;

const mounted: { unmount(): void }[] = [];
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

async function setup(command = vi.fn(async (_code: number) => new Uint8Array(0))) {
  setCameraTransport(makeFakeTransport({ command }));
  useState("camera-status").value = "connected";
  useState("liveview-active").value = true;
  useState("liveview-has-frame").value = true;
  useState("liveview-frame-size").value = { width: 1000, height: 500 };
  const app = await mountComposable(() => ({
    gimbal: useGimbal(),
    tracking: useTracking(),
    live: useLiveView(),
  }));
  const stick = await mountSuspended(CameraGimbalStick, { attachTo: document.body });
  mounted.push(stick);
  const layer = () => stick.find<HTMLElement>('[role="application"]');
  const pointer = async (type: string, x: number, y: number, more: PointerEventInit = {}) => {
    layer().element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : more.button === 2 ? 2 : 1,
        clientX: x,
        clientY: y,
        ...more,
      }),
    );
    await settle();
  };
  const focused = () => useState<FocusMark | null>("focus-mark").value?.box;
  const sent = (code: number) => command.mock.calls.filter(([c]) => c === code).length;
  return { ...app, layer, pointer, focused, sent, stick, command };
}

const key = async (type: "keydown" | "keyup", name: string, more: KeyboardEventInit = {}) => {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, ...more }),
  );
  await settle();
};

const still = (vector: { pan: number; tilt: number }) => vector.pan === 0 && vector.tilt === 0;

describe("CameraGimbalStick", () => {
  beforeEach(() => {
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });

  afterEach(async () => {
    for (const one of mounted.splice(0)) one.unmount();
    await new Promise((resolve) => setTimeout(resolve, 250));
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(undefined, { reset: true });
  });

  it("steers while dragged and stands still on release", async () => {
    const { gimbal, pointer } = await setup();
    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 140, 100);
    expect(gimbal.vector.value.pan).toBeGreaterThan(0);
    expect(gimbal.owner.value).toBe("manual");
    await pointer("pointerup", 140, 100);
    expect(still(gimbal.vector.value)).toBe(true);
    expect(gimbal.owner.value).toBe("none");
  });

  it("has nothing to grab before a picture is drawn", async () => {
    const { live, layer } = await setup();
    live.hasFrame.value = false;
    await settle();
    expect(layer().exists()).toBe(false);
  });

  it.each([
    [
      "the pointer is lost",
      (h: Awaited<ReturnType<typeof setup>>) => h.pointer("lostpointercapture", 0, 0),
    ],
    [
      "the button turns out to be up",
      (h: Awaited<ReturnType<typeof setup>>) => h.pointer("pointermove", 150, 100, { buttons: 0 }),
    ],
    ["the window loses focus", async () => void window.dispatchEvent(new Event("blur"))],
    [
      "the picture goes away",
      async (h: Awaited<ReturnType<typeof setup>>) => void (h.live.hasFrame.value = false),
    ],
    ["the page closes", async () => mounted.splice(0).forEach((one) => one.unmount())],
  ])("lets go when %s", async (_name, happen) => {
    const h = await setup();
    await h.pointer("pointerdown", 100, 100);
    await h.pointer("pointermove", 140, 100);
    expect(still(h.gimbal.vector.value)).toBe(false);
    await happen(h);
    await settle();
    expect(still(h.gimbal.vector.value)).toBe(true);
  });

  it("lets go when the window is hidden", async () => {
    const { gimbal, pointer } = await setup();
    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 140, 100);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(still(gimbal.vector.value)).toBe(true);
    hidden.mockRestore();
  });

  it("ignores a second finger", async () => {
    const { gimbal, pointer } = await setup();
    await pointer("pointerdown", 100, 100, { isPrimary: false, pointerId: 2 });
    await pointer("pointermove", 140, 100, { pointerId: 2 });
    expect(still(gimbal.vector.value)).toBe(true);

    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 140, 100);
    const held = gimbal.vector.value;
    await pointer("pointerup", 300, 100, { pointerId: 2 });
    expect(gimbal.vector.value).toEqual(held);
  });

  it("cancels tracking once, then steers", async () => {
    const { gimbal, tracking, pointer, sent } = await setup();
    await tracking.trackAuto();
    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 140, 100);
    await pointer("pointermove", 145, 100);
    expect(sent(CANCEL)).toBe(1);
    expect(gimbal.owner.value).toBe("manual");
    expect(gimbal.vector.value.pan).toBeGreaterThan(0);
  });

  it("says so and stays put when tracking will not let go", async () => {
    const command = vi.fn(async (code: number) => {
      if (code === CANCEL) throw new Error("no answer");
      return new Uint8Array(0);
    });
    const { gimbal, tracking, pointer, sent } = await setup(command);
    await tracking.trackAuto();
    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 140, 100);
    await pointer("pointermove", 160, 100);
    expect(still(gimbal.vector.value)).toBe(true);
    expect(gimbal.error.value).toContain("Tracking is still on");
    expect(sent(CANCEL)).toBe(1);
  });

  it("asks for a fresh press after a recenter", async () => {
    const { gimbal } = await setup();
    await key("keydown", "ArrowLeft");
    expect(gimbal.vector.value.pan).toBeLessThan(0);
    await gimbal.recenter();
    await key("keydown", "ArrowLeft", { repeat: true });
    expect(still(gimbal.vector.value)).toBe(true);
    await key("keyup", "ArrowLeft");
    await key("keydown", "ArrowLeft");
    expect(gimbal.vector.value.pan).toBeLessThan(0);
    await key("keyup", "ArrowLeft");
  });

  it("leaves the arrows to whatever else has focus", async () => {
    const { gimbal } = await setup();
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    await key("keydown", "ArrowLeft");
    expect(still(gimbal.vector.value)).toBe(true);
  });

  it("leaves the arrows to an open picker", async () => {
    const { gimbal } = await setup();
    const picker = document.createElement("div");
    picker.setAttribute("data-camera-layer", "");
    document.body.append(picker);
    await key("keydown", "ArrowLeft");
    expect(still(gimbal.vector.value)).toBe(true);
    picker.remove();
    await key("keydown", "ArrowLeft");
    expect(gimbal.vector.value.pan).toBeLessThan(0);
    await key("keyup", "ArrowLeft");
  });

  it("keeps drawing after a box that is too small, and says why", async () => {
    const { tracking, pointer, sent } = await setup();
    tracking.selecting.value = true;
    await pointer("pointerdown", 100, 100);
    await pointer("pointerup", 103, 103);
    expect(tracking.selecting.value).toBe(true);
    expect(tracking.error.value).toContain("too small");
    expect(sent(FOCUS)).toBe(0);
  });

  it("drops a half-drawn box when box drawing is put down", async () => {
    const { tracking, pointer, sent } = await setup();
    tracking.selecting.value = true;
    await pointer("pointerdown", 100, 100);
    await pointer("pointermove", 400, 300);
    await key("keydown", "Escape");
    expect(tracking.selecting.value).toBe(false);
    await pointer("pointerup", 400, 300);
    expect(sent(237)).toBe(0);
    expect(sent(FOCUS)).toBe(0);
  });

  const RIGHT = { button: 2 } as const;

  it("does not focus on a plain click", async () => {
    const { pointer, sent } = await setup();
    await pointer("pointerdown", 400, 200);
    await pointer("pointerup", 400, 200);
    expect(sent(FOCUS)).toBe(0);
  });

  it("only focuses on a right-click", async () => {
    const { pointer, sent, focused } = await setup();
    await pointer("pointerdown", 400, 200, RIGHT);
    await pointer("pointerup", 400, 200, RIGHT);
    expect(sent(TRACK)).toBe(0);
    expect(sent(FOCUS)).toBe(1);
    const box = focused()!;
    expect(box.x + box.w / 2).toBeCloseTo(0.4);
    expect(box.y + box.h / 2).toBeCloseTo(0.4);
  });

  it("focuses on a Control-click, which is a Mac's right-click", async () => {
    const { pointer, sent } = await setup();
    await pointer("pointerdown", 400, 200, { ctrlKey: true });
    await pointer("pointerup", 400, 200, { ctrlKey: true });
    expect(sent(FOCUS)).toBe(1);
  });

  it("focuses on the box a right-drag draws and follows what is in it", async () => {
    const { gimbal, pointer, sent, focused } = await setup();
    await pointer("pointerdown", 200, 100, RIGHT);
    await pointer("pointermove", 600, 300, RIGHT);
    expect(still(gimbal.vector.value)).toBe(true);
    expect(gimbal.owner.value).toBe("none");
    await pointer("pointerup", 600, 300, RIGHT);
    expect(sent(FOCUS)).toBe(1);
    const box = focused()!;
    expect(box.x).toBeCloseTo(0.2);
    expect(box.y).toBeCloseTo(0.2);
    expect(box.w).toBeCloseTo(0.4);
    expect(box.h).toBeCloseTo(0.4);
    expect(sent(TRACK)).toBe(1);
    expect(gimbal.owner.value).toBe("tracking");
    expect(still(gimbal.vector.value)).toBe(true);
  });

  it("still follows the subject when the camera refuses the focus area", async () => {
    const { tracking, pointer, sent } = await setup(
      vi.fn(async (code: number) => {
        if (code === FOCUS) throw new Error("refused");
        return new Uint8Array(0);
      }),
    );
    await pointer("pointerdown", 200, 100, RIGHT);
    await pointer("pointermove", 600, 300, RIGHT);
    await pointer("pointerup", 600, 300, RIGHT);
    expect(sent(TRACK)).toBe(1);
    expect(tracking.starting.value).toBe(true);
  });

  it("focuses where a drag too thin for an area began", async () => {
    const { pointer, sent, focused } = await setup();
    await pointer("pointerdown", 400, 200, RIGHT);
    await pointer("pointermove", 430, 201, RIGHT);
    await pointer("pointerup", 430, 201, RIGHT);
    expect(sent(FOCUS)).toBe(1);
    expect(focused()!.x + focused()!.w / 2).toBeCloseTo(0.4);
    expect(sent(TRACK)).toBe(0);
  });

  it("takes a right-drag as the box when box drawing is armed", async () => {
    const { tracking, pointer, sent } = await setup();
    tracking.selecting.value = true;
    await pointer("pointerdown", 200, 100, RIGHT);
    await pointer("pointermove", 600, 300, RIGHT);
    await pointer("pointerup", 600, 300, RIGHT);
    expect(sent(FOCUS)).toBe(1);
    expect(sent(TRACK)).toBe(1);
    expect(tracking.selecting.value).toBe(false);
  });

  it("drops a focus area when the right button turns out to be up", async () => {
    const { pointer, sent } = await setup();
    await pointer("pointerdown", 200, 100, RIGHT);
    await pointer("pointermove", 600, 300, { ...RIGHT, buttons: 1 });
    await pointer("pointerup", 600, 300, RIGHT);
    expect(sent(FOCUS)).toBe(0);
  });

  it("ignores the middle button and keeps the system menu shut", async () => {
    const { gimbal, pointer, layer, sent } = await setup();
    await pointer("pointerdown", 200, 100, { button: 1, buttons: 4 });
    await pointer("pointermove", 600, 300, { button: 1, buttons: 4 });
    expect(still(gimbal.vector.value)).toBe(true);
    await pointer("pointerup", 600, 300, { button: 1 });
    expect(sent(FOCUS)).toBe(0);
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    layer().element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });

  const click = async (h: Awaited<ReturnType<typeof setup>>, to = 100, more = {}) => {
    await h.pointer("pointerdown", 100, 100, more);
    if (to !== 100) await h.pointer("pointermove", to, 100, more);
    await h.pointer("pointerup", to, 100, more);
  };
  const doubleClick = async (h: Awaited<ReturnType<typeof setup>>) => {
    await h.layer().trigger("dblclick");
    await settle();
  };

  it("has the camera pick a subject on a double-click", async () => {
    const h = await setup();
    await click(h);
    expect(h.sent(AUTO_TRACK)).toBe(0);
    await click(h);
    await doubleClick(h);
    expect(h.sent(AUTO_TRACK)).toBe(1);
    expect(h.sent(FOCUS)).toBe(0);
    expect(still(h.gimbal.vector.value)).toBe(true);
    expect(h.tracking.auto.value).toBe(true);
  });

  it("does not take a click and a quick drag for a double-click", async () => {
    const h = await setup();
    await click(h);
    await click(h, 140);
    await doubleClick(h);
    expect(h.sent(AUTO_TRACK)).toBe(0);
  });

  it("does not track on a double right-click", async () => {
    const h = await setup();
    await click(h, 100, RIGHT);
    await click(h, 100, RIGHT);
    await doubleClick(h);
    expect(h.sent(AUTO_TRACK)).toBe(0);
  });
});
