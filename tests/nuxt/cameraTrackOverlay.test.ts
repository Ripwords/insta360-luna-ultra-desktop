import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import CameraTrackOverlay from "~/components/CameraTrackOverlay.vue";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

vi.mock("@vueuse/core", async (original) => ({
  ...(await original<typeof import("@vueuse/core")>()),
  useElementSize: () => ({ width: ref(1000), height: ref(500) }),
}));

const FOCUS = 9;
const COMPOSE = 244;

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
    tracking: useTracking(),
    live: useLiveView(),
    focus: useTapFocus(),
  }));
  const overlay = await mountSuspended(CameraTrackOverlay, { attachTo: document.body });
  mounted.push(overlay);
  const sent = (code: number) => command.mock.calls.filter(([c]) => c === code).length;
  return { ...app, overlay, sent };
}

const press = async (key: string, more: KeyboardEventInit = {}) => {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }),
  );
  await settle();
};

const GRID = '[aria-label="Where to keep the subject"]';

async function openGrid(command?: Parameters<typeof setup>[0]) {
  const h = await setup(command);
  h.tracking.sample.value = { state: "tracking", box: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } };
  h.tracking.framing.value = true;
  await settle();
  return h;
}

describe("CameraTrackOverlay", () => {
  afterEach(() => {
    for (const one of mounted.splice(0)) one.unmount();
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(undefined, { reset: true });
  });

  it("opens the framing grid with the focus inside", async () => {
    const { overlay } = await openGrid();
    expect(overlay.find(GRID).exists()).toBe(true);
    expect(document.activeElement?.closest(GRID)).not.toBeNull();
  });

  it("closes the grid on a press beside the points", async () => {
    const { overlay, tracking, sent } = await openGrid();
    overlay.find(GRID).element.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await settle();
    expect(tracking.framing.value).toBe(false);
    expect(sent(FOCUS)).toBe(0);
  });

  it("closes the grid with Escape", async () => {
    const { tracking } = await openGrid();
    await press("Escape");
    expect(tracking.framing.value).toBe(false);
  });

  it("closes the grid once the camera took the point", async () => {
    const { overlay, tracking, sent } = await openGrid();
    await overlay.find(`${GRID} button`).trigger("click");
    await settle();
    expect(sent(COMPOSE)).toBe(1);
    expect(tracking.framing.value).toBe(false);
  });

  it("keeps the grid open for another try when the camera refuses", async () => {
    const { overlay, tracking } = await openGrid(
      vi.fn(async (code: number) => {
        if (code === COMPOSE) throw new Error("no answer");
        return new Uint8Array(0);
      }),
    );
    await overlay.find(`${GRID} button`).trigger("click");
    await settle();
    expect(tracking.framing.value).toBe(true);
    expect(tracking.error.value).toBe("no answer");
  });

  it("puts the focus square away with the picture", async () => {
    const { live, focus } = await setup();
    await focus.focusAt({ x: 0.5, y: 0.5 }, { width: 1000, height: 500 });
    live.hasFrame.value = false;
    await settle();
    expect(focus.mark.value).toBeNull();
  });
});
