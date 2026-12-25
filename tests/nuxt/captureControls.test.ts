import { mountSuspended } from "@nuxt/test-utils/runtime";
import type { VueWrapper } from "@vue/test-utils";
import { UApp } from "#components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Component, defineComponent, h } from "vue";
import CameraCaptureBar from "~/components/CameraCaptureBar.vue";
import CameraLensMenu from "~/components/CameraLensMenu.vue";
import CameraProBar from "~/components/CameraProBar.vue";
import CameraZoomDial from "~/components/CameraZoomDial.vue";
import { REPEAT_GUARD_MS } from "~/composables/useCameraCapture";
import { SETTLE_LIMIT_MS } from "~/composables/useCameraSettings";
import { ZOOM_SETTLE_MS } from "~/composables/useCameraZoom";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";

const EMPTY = new Uint8Array(0);

const VIDEO_SETTINGS: ProtoObject = {
  record_resolution: "RES_3840_2160P30",
  color_mode: "COLOR_MODE_NORMAL",
  gamma_mode: "FILTER_NONE",
  zoom_scale: 2,
};

function camera(photography: ProtoObject = VIDEO_SETTINGS, device: ProtoObject = {}) {
  const cam = {
    photography,
    state: "NOT_CAPTURE",
    sent: [] as number[],
    writes: [] as ProtoObject[],
    silent: false,
    commands: () => cam.sent.filter((code) => [3, 4, 5, 22, 23].includes(code)),
  };
  const command = async (code: number, body: Uint8Array) => {
    cam.sent.push(code);
    if (code === 4 || code === 22) cam.state = "NORMAL_CAPTURE";
    if (code === 5 || code === 23) cam.state = "NOT_CAPTURE";
    if (code === 15) {
      return encodeMessage(MSG.GetCurrentCaptureStatusResp, {
        status: { state: cam.state, capture_time: 3 },
      });
    }
    if (code === 8) {
      return encodeMessage(MSG.GetOptionsResp, {
        option_types: decodeMessage(MSG.GetOptions, body).option_types as string[],
        value: { video_sub_mode: "VIDEO_NORMAL", photo_sub_mode: "PHOTO_NONE", ...device },
      });
    }
    if (code === 9) {
      const request = decodeMessage(MSG.SetPhotographyOptions, body);
      const value = (request.value as ProtoObject | undefined) ?? {};
      cam.writes.push(value);
      cam.photography = { ...cam.photography, ...value };
      return encodeMessage(MSG.SetPhotographyOptionsResp, {
        success_types: request.option_types as string[],
      });
    }
    if (code === 10 && !cam.silent) {
      return encodeMessage(MSG.GetPhotographyOptionsResp, {
        option_types: decodeMessage(MSG.GetPhotographyOptions, body).option_types as string[],
        value: cam.photography,
      });
    }
    return EMPTY;
  };
  setCameraTransport(makeFakeTransport({ command: vi.fn(command) }));
  return cam;
}

const mounted: VueWrapper[] = [];

async function show(component: Component) {
  useState<string>("camera-status").value = "connected";
  const wrapper = await mountSuspended(
    defineComponent(() => () => h(UApp, null, { default: () => h(component) })),
    { attachTo: document.body },
  );
  mounted.push(wrapper);
  await vi.advanceTimersByTimeAsync(50);
  return wrapper;
}

const settle = () => vi.advanceTimersByTimeAsync(20);
const layer = () => document.querySelector<HTMLElement>("[data-camera-layer]");
const press = (key: string, target: Element | null = document.activeElement) =>
  target!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  useState<string>("camera-status").value = "disconnected";
  await vi.advanceTimersByTimeAsync(SETTLE_LIMIT_MS * 3);
  vi.useRealTimers();
  resetCameraTransport();
  clearNuxtState(undefined, { reset: true });
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("the shutter and mode strip", () => {
  it("names the settings after the active mode", async () => {
    camera();
    const bar = await show(CameraCaptureBar);
    expect(bar.get("h2").text()).toBe("Video settings");
    useState<string>("camera-capture-mode").value = "photo";
    await settle();
    expect(bar.get("h2").text()).toBe("Photo settings");
  });

  it("offers Stop, and only Stop, once recording", async () => {
    const cam = camera();
    const bar = await show(CameraCaptureBar);
    await bar.get("[aria-label='Start recording']").trigger("click");
    await vi.advanceTimersByTimeAsync(REPEAT_GUARD_MS + 1500);
    expect(cam.commands()).toEqual([4]);
    await bar.get("[aria-label='Stop recording']").trigger("click");
    await vi.advanceTimersByTimeAsync(1500);
    expect(cam.commands()).toEqual([4, 5]);
    expect(bar.find("[aria-label='Start recording']").exists()).toBe(true);
  });

  it("shows Stop for a recording that was already running", async () => {
    const cam = camera();
    cam.state = "TIMELAPSE_CAPTURE";
    const bar = await show(CameraCaptureBar);
    await vi.advanceTimersByTimeAsync(1500);
    await bar.get("[aria-label='Stop recording']").trigger("click");
    await settle();
    expect(cam.commands()).toEqual([23]);
  });

  it("does not press the shutter again while Enter is held", async () => {
    camera();
    const bar = await show(CameraCaptureBar);
    const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true });
    bar.get("[aria-label='Start recording']").element.dispatchEvent(held);
    expect(held.defaultPrevented).toBe(true);
  });

  it("holds the mode while recording, and marks the one in use", async () => {
    const cam = camera();
    cam.state = "NORMAL_CAPTURE";
    const bar = await show(CameraCaptureBar);
    await vi.advanceTimersByTimeAsync(1500);
    const modes = bar.get("[aria-label='Capture mode']").findAll("button");
    expect(modes.filter((mode) => mode.attributes("aria-pressed") === "true")).toHaveLength(1);
    expect(modes.every((mode) => mode.attributes("aria-disabled") === "true")).toBe(true);
    const before = cam.sent.filter((code) => code === 7).length;
    await modes.at(-1)!.trigger("click");
    await settle();
    expect(cam.sent.filter((code) => code === 7)).toHaveLength(before);
  });
});

describe("the pro bar", () => {
  const chip = (bar: Awaited<ReturnType<typeof show>>, label: string) =>
    bar.findAll("[data-chip]").find((item) => item.get("[data-label]").text() === label);
  const list = (label: string) =>
    document.querySelector<HTMLElement>(`[role='listbox'][aria-label='${label}']`);
  const inList = (label: string) => [
    ...(list(label)?.querySelectorAll<HTMLElement>("[role='option']") ?? []),
  ];
  const openGroup = async (bar: Awaited<ReturnType<typeof show>>, label: string) => {
    await chip(bar, label)!.trigger("click");
    await settle();
  };

  it("reads each mode out in a few groups", async () => {
    camera();
    const bar = await show(CameraProBar);
    const mode = useState<string>("camera-capture-mode");
    const labels = () => bar.findAll("[data-label]").map((item) => item.text());
    expect(bar.find("[role='group'][aria-label='Video settings']").exists()).toBe(true);
    expect(labels()).toEqual(["Format", "Look", "Exposure", "White balance"]);
    expect(chip(bar, "Format")!.text()).toContain("4K30 fps16:9");
    expect(chip(bar, "Look")!.text()).toContain("Standard");
    expect(chip(bar, "Exposure")!.text()).toContain("Auto");
    expect(chip(bar, "Format")!.attributes("aria-expanded")).toBe("false");

    mode.value = "photo";
    await settle();
    expect(bar.find("[role='group'][aria-label='Photo settings']").exists()).toBe(true);
    expect(labels().slice(0, 3)).toEqual(["Format", "Look", "Exposure"]);
    expect(labels().slice(-2)).toEqual(["Live photo", "Self-timer"]);

    mode.value = "timelapse";
    await settle();
    expect(labels().at(-1)).toBe("Timing");
    await openGroup(bar, "Format");
    expect(list("Resolution")).not.toBeNull();
    expect(list("Frame rate")).toBeNull();
    expect(layer()!.textContent).toContain("Fixed in this mode");
  });

  it("reads out only the exposure that was set by hand", async () => {
    camera({
      ...VIDEO_SETTINGS,
      video_exposure: { iso: 400, shutter_speed: 0.01 },
      exposure_bias: 3,
    });
    const bar = await show(CameraProBar);
    expect(chip(bar, "Exposure")!.text()).toContain("ISO 400");
    expect(chip(bar, "Exposure")!.text()).toContain("1/100");
    expect(chip(bar, "Exposure")!.text()).toContain("+1.0 EV");
    expect(chip(bar, "Exposure")!.text()).not.toContain("Auto");
  });

  it("opens a group's settings side by side and moves between them", async () => {
    camera();
    const bar = await show(CameraProBar);
    await openGroup(bar, "Exposure");
    expect(
      [...document.querySelectorAll("[role='listbox']")].map((one) =>
        one.getAttribute("aria-label"),
      ),
    ).toEqual(["ISO", "Shutter speed", "Brightness"]);
    expect(list("ISO")!.contains(document.activeElement)).toBe(true);
    press("ArrowRight");
    press("ArrowRight");
    expect(list("Brightness")!.contains(document.activeElement)).toBe(true);
    press("ArrowRight");
    expect(list("Brightness")!.contains(document.activeElement)).toBe(true);
    press("ArrowLeft");
    expect(list("Shutter speed")!.contains(document.activeElement)).toBe(true);
  });

  it("keeps explanations behind an icon, out of the lists", async () => {
    camera();
    const bar = await show(CameraProBar);
    await openGroup(bar, "Exposure");
    expect(layer()!.textContent).not.toContain("brighter");
    expect(layer()!.querySelector("button[aria-label^='Brightness: ']")).not.toBeNull();
  });

  it("lets a conflicting fixed frame rate be left alone or corrected", async () => {
    const cam = camera({ ...VIDEO_SETTINGS, record_resolution: "RES_3840_2160P60" });
    const bar = await show(CameraProBar);
    useState<string>("camera-capture-mode").value = "timelapse";
    await settle();
    await openGroup(bar, "Format");
    const rates = () => inList("Frame rate");
    expect(rates().map((item) => item.textContent?.trim())).toEqual(["Keep 60 fps", "30 fps"]);
    rates()[0]!.click();
    await settle();
    expect(cam.writes).toEqual([]);
    rates()[1]!.click();
    await settle();
    expect(cam.writes).toEqual([{ record_resolution: "RES_3840_2160P30" }]);
  });

  it("keeps result marks on settings and leaves zoom feedback to the dial", async () => {
    camera();
    const bar = await show(CameraProBar);
    useFieldWrites().status.value = {
      zoom_scale: { outcome: "differs", actual: "2", at: Date.now() },
      white_balance_value: { outcome: "differs", actual: "5200", at: Date.now() },
    };
    await settle();
    expect(chip(bar, "White balance")!.text()).toContain("5200 K");
    expect(bar.get("[role='status']").text()).toContain("5200 K");
    expect(bar.text()).not.toContain("Zoom");
  });

  it("says Unknown rather than a default when the camera says nothing", async () => {
    const cam = camera();
    cam.silent = true;
    const bar = await show(CameraProBar);
    await settle();
    expect(chip(bar, "Exposure")!.text()).toContain("Unknown");
    expect(bar.findAll("button").filter((item) => item.text() === "Retry")).toHaveLength(1);
    cam.silent = false;
    await bar
      .findAll("button")
      .find((item) => item.text() === "Retry")!
      .trigger("click");
    await vi.advanceTimersByTimeAsync(50);
    expect(chip(bar, "Exposure")!.text()).toContain("Auto");
    expect(bar.text()).not.toContain("Retry");
  });

  it("opens on the value in use, moves with the keys and gives focus back", async () => {
    const cam = camera();
    const bar = await show(CameraProBar);
    const wb = chip(bar, "White balance")!;
    (wb.element as HTMLElement).focus();
    await wb.trigger("click");
    await settle();
    expect(bar.element.contains(layer())).toBe(false);
    expect(document.activeElement?.textContent?.trim()).toBe("Auto");
    press("End");
    expect(document.activeElement?.textContent?.trim()).toBe("10000 K");
    press("ArrowUp");
    expect(document.activeElement?.textContent?.trim()).toBe("9800 K");

    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    press("Escape");
    window.removeEventListener("keydown", outer);
    await settle();
    expect(layer()).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(wb.element);
    expect(cam.writes).toEqual([]);
  });

  it("opens the shutter list near twice the frame rate while it is on Auto", async () => {
    camera();
    const bar = await show(CameraProBar);
    const top = vi
      .spyOn(HTMLElement.prototype, "offsetTop", "get")
      .mockImplementation(function (this: HTMLElement) {
        return [...(this.parentElement?.children ?? [])].indexOf(this) * 32;
      });
    await openGroup(bar, "Exposure");
    top.mockRestore();
    const shown = inList("Shutter speed")[list("Shutter speed")!.scrollTop / 32];
    expect(shown?.textContent?.trim()).toBe("1/60");
  });

  it("writes a choice, closing only when it was the only list", async () => {
    const cam = camera();
    const bar = await show(CameraProBar);
    await openGroup(bar, "Look");
    inList("Sharpness").at(-1)!.click();
    await settle();
    expect(layer()).not.toBeNull();
    expect(cam.writes).toEqual([{ sharpness: 2 }]);
    press("Escape");
    await settle();

    await openGroup(bar, "White balance");
    inList("White balance")[1]!.click();
    await settle();
    expect(layer()).toBeNull();
    expect(cam.writes).toHaveLength(2);
  });

  it("explains a format that is held during a recording, and does not send it", async () => {
    const cam = camera();
    cam.state = "NORMAL_CAPTURE";
    mounted.push(await mountSuspended(CameraCaptureBar));
    const bar = await show(CameraProBar);
    await vi.advanceTimersByTimeAsync(1500);
    expect(chip(bar, "Format")!.text()).toContain("Locked");
    expect(chip(bar, "Exposure")!.text()).not.toContain("Locked");
    await openGroup(bar, "Format");
    expect(layer()!.textContent).toMatch(/recording|capture/i);
    inList("Frame rate")
      .find((item) => item.getAttribute("aria-selected") !== "true")!
      .click();
    await settle();
    expect(cam.writes).toEqual([]);
  });

  it("closes the list when the capture mode changes", async () => {
    camera();
    const bar = await show(CameraProBar);
    await openGroup(bar, "Exposure");
    expect(layer()).not.toBeNull();
    useCameraSettings().mode.value = "FUNCTION_MODE_NORMAL_IMAGE";
    await settle();
    expect(layer()).toBeNull();
  });
});

describe("the zoom dial", () => {
  it("keeps its marks in view, as one stop for the Tab key", async () => {
    camera();
    const dial = await show(CameraZoomDial);
    await vi.advanceTimersByTimeAsync(5000);
    expect(dial.get("[data-marks]").attributes("inert")).toBeUndefined();
    const slider = dial.get("[role='slider']");
    expect(slider.attributes("aria-orientation")).toBe("vertical");
    expect(slider.find("button").exists()).toBe(false);
  });

  it("goes to either end with Home and End", async () => {
    const cam = camera(VIDEO_SETTINGS, { firmwareRevision: "1.1.8" });
    const dial = await show(CameraZoomDial);
    const slider = dial.get("[role='slider']");
    await slider.trigger("keydown", { key: "Home" });
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS + 50);
    expect(cam.writes.at(-1)).toMatchObject({ zoom_scale: 1 });
  });

  it("offers the way back up when zoomed out past the telephoto lens", async () => {
    const cam = camera({ ...VIDEO_SETTINGS, zoom_scale: 1 });
    const dial = await show(CameraZoomDial);
    useLens().choose("tele");
    await settle();
    expect(dial.text()).toContain("Under 4.5x");
    expect(dial.text()).not.toContain("1.5x");
    await dial
      .findAll("button")
      .find((item) => item.text().includes("Zoom to 4.5"))!
      .trigger("click");
    await vi.advanceTimersByTimeAsync(ZOOM_SETTLE_MS + 50);
    expect(cam.writes.at(-1)).toMatchObject({ zoom_scale: 3 });
  });
});

describe("the lens menu", () => {
  it("says a lens was chosen by hand", async () => {
    camera();
    const menu = await show(CameraLensMenu);
    useLens().choose("tele");
    await settle();
    expect(menu.get("button").attributes("aria-label")).toContain("chosen by hand");
  });
});
