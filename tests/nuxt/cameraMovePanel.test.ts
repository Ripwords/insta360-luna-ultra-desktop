import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { UApp } from "#components";
import CameraMovePanel from "~/components/CameraMovePanel.vue";
import type { MarkedPoint, MoveState } from "~/composables/useGimbalMove";
import type { MovePoint } from "~/utils/gimbalMove";
import type { CaptureStatus } from "~/utils/lunaCapture";
import { concatBytes, decodeRaw, encodeFloat32 } from "~/utils/protobuf";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";

let page: Awaited<ReturnType<typeof mountSuspended>> | undefined;
let picture: HTMLElement;
let angle = { pan: 0, tilt: 0 };

async function settle() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("button")].find(
    (el) => el.getAttribute("aria-label") === name || el.textContent?.trim() === name,
  );
const bar = () => document.querySelector<HTMLElement>('[role="group"]');
const escape = () =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
const state = () => useState<MoveState>("gimbal-move-state");

async function press(name: string) {
  const el = button(name);
  if (!el) throw new Error(`No button "${name}"`);
  el.focus();
  el.click();
  await settle();
}

async function bothSet() {
  useState<MovePoint | null>("gimbal-move-a").value = { pan: 0, tilt: 0, zoom: 1 };
  useState<MovePoint | null>("gimbal-move-b").value = { pan: 40, tilt: 0, zoom: 1 };
  await settle();
}

describe("CameraMovePanel", () => {
  beforeEach(async () => {
    angle = { pan: 0, tilt: 0 };
    setCameraTransport(
      makeFakeTransport({
        command: vi.fn(async (code: number, body: Uint8Array) =>
          code === 226 && decodeRaw(body)[0]?.value === 6
            ? concatBytes([encodeFloat32(3, angle.tilt), encodeFloat32(4, angle.pan)])
            : new Uint8Array(0),
        ),
      }),
    );
    useState<string>("camera-status").value = "connected";
    useState<boolean>("liveview-active").value = true;
    useState<boolean>("liveview-has-frame").value = true;
    picture = document.createElement("div");
    picture.setAttribute("role", "application");
    picture.getBoundingClientRect = () => new DOMRect(90, 170, 750, 266);
    document.body.append(picture);
    page = await mountSuspended(
      defineComponent({ render: () => h(UApp, () => h(CameraMovePanel)) }),
      { attachTo: document.body },
    );
    await settle();
  });

  afterEach(() => {
    page?.unmount();
    page = undefined;
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(undefined, { reset: true });
  });

  it("leads from nothing set to a move that is ready, one step at a time", async () => {
    expect(bar()).toBeNull();
    await press("Point-to-point");
    expect(bar()?.textContent).toContain("Aim at the start of the move");
    expect(button("Set B")).toBeUndefined();
    expect(document.activeElement).toBe(button("Set A"));

    await press("Set A");
    expect(bar()?.textContent).toContain("Now aim at the end of the move");
    expect(document.activeElement).toBe(button("Set B"));
    expect(button("Record move")).toHaveProperty("disabled", true);

    angle = { pan: 40, tilt: 0 };
    await press("Set B");
    expect(button("Record move")).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(button("Record move"));
  });

  it("says why B cannot be the same picture, and stays on that step", async () => {
    await press("Point-to-point");
    await press("Set A");
    await press("Set B");
    expect(bar()?.textContent).toContain("It would be the same picture as A");
    expect(button("Set B")).toBeDefined();
  });

  it("swaps both framings and pictures while keeping track of the camera", async () => {
    await press("Point-to-point");
    expect(button("Swap A and B")).toHaveProperty("disabled", true);
    const a = { pan: 5, tilt: 0, zoom: 3, picture: "a.jpg" };
    const b = { pan: 0, tilt: 2, zoom: 1, picture: "b.jpg" };
    useState<MarkedPoint>("gimbal-move-a").value = a;
    useState<MarkedPoint>("gimbal-move-b").value = b;
    useState("gimbal-move-reached").value = "b";
    await settle();
    await press("Swap A and B");
    expect(useState("gimbal-move-a").value).toEqual(b);
    expect(useState("gimbal-move-b").value).toEqual(a);
    expect(button("At A")).toBeDefined();
  });

  it("clears A and leaves B alone", async () => {
    await bothSet();
    await press("Point-to-point");
    await press("Clear A");
    expect(useState("gimbal-move-a").value).toBeNull();
    expect(useState("gimbal-move-b").value).not.toBeNull();
    expect(document.activeElement).toBe(button("Set A"));
    expect(button("Record move")).toHaveProperty("disabled", true);
  });

  it("is not a dialog, so the arrow keys keep steering the camera", async () => {
    await press("Point-to-point");
    expect(document.querySelector('[role="dialog"], [data-camera-layer]')).toBeNull();
  });

  it("closes on Esc and gives the focus back, keeping both ends", async () => {
    await bothSet();
    await press("Point-to-point");
    escape();
    await settle();
    expect(bar()).toBeNull();
    expect(document.activeElement).toBe(button("Point-to-point"));
    expect(useState("gimbal-move-a").value).not.toBeNull();
  });

  it("leaves Esc to the box that is being drawn", async () => {
    await press("Point-to-point");
    useState<boolean>("track-selecting").value = true;
    await settle();
    escape();
    await settle();
    expect(bar()).not.toBeNull();
  });

  it("offers only the move while a recording runs that it did not start", async () => {
    await bothSet();
    await press("Point-to-point");
    useState<CaptureStatus>("camera-capture-reported").value = {
      state: "NORMAL_CAPTURE",
      seconds: 3,
      activity: "recording",
    };
    await settle();
    expect(button("Record move")).toBeUndefined();
    expect(button("Start move")).toBeDefined();
  });

  it("shows how far a take is, with one way to stop it", async () => {
    await bothSet();
    await press("Point-to-point");
    state().value = { at: "moving", recording: true, since: Date.now() - 6000, ms: 12_000 };
    await settle();
    expect(bar()?.textContent).toContain("Recording the move");
    const shown = document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow");
    expect(Number(shown)).toBeGreaterThanOrEqual(48);
    expect(Number(shown)).toBeLessThanOrEqual(55);
    expect(bar()?.querySelectorAll("button")).toHaveLength(1);
    expect(button("Stop")).toBeDefined();
  });

  it.each([
    ["Esc", escape],
    [
      "a press on the picture",
      () => picture.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true })),
    ],
  ])("stops a move that is under way on %s", async (_, act) => {
    await bothSet();
    await press("Point-to-point");
    await press("Record move");
    expect(button("Stop")).toBeDefined();
    act();
    await vi.waitFor(() => expect(state().value).toEqual({ at: "stopped" }));
    await settle();
    expect(bar()?.textContent).toContain("Stopped.");
  });
});
