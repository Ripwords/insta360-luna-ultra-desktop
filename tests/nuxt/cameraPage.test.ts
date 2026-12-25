import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import type { VueWrapper } from "@vue/test-utils";
import { UApp } from "#components";
import CameraPage from "~/pages/camera.vue";
import type { ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

let page: VueWrapper | undefined;

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function setup(overrides: Parameters<typeof makeFakeTransport>[0] = {}) {
  const transport = makeFakeTransport(overrides);
  setCameraTransport(transport);
  const { camera, live } = await mountComposable(() => ({
    camera: useCamera(),
    live: useLiveView(),
  }));
  await camera.connect();
  page = await mountSuspended(defineComponent({ render: () => h(UApp, () => h(CameraPage)) }));
  await settle();
  return { page, transport, live };
}

const device = () => useState<ProtoObject>("camera-device-options");
const settings = () => useState<ProtoObject>("camera-settings");

afterEach(() => {
  page?.unmount();
  page = undefined;
  resetCameraTransport();
  document.body.innerHTML = "";
  clearNuxtState(undefined, { reset: true });
});

describe("the camera page's status area", () => {
  it("puts what costs the shot first, and announces it at once", async () => {
    const { page } = await setup();
    useState<string | null>("camera-settings-error").value = "The camera refused the shutter.";
    useState<number>("camera-temperature").value = 4;
    device().value = {
      storage_state: { card_state: "STOR_CS_NOSPACE" },
      battery_status: { battery_level: 5 },
    };
    await nextTick();
    const alerts = page.findAll('[role="alert"] li').map((line) => line.text());
    expect(alerts).toEqual([
      "Too hot, the camera is shutting down",
      "Storage is full",
      "Battery at 5%",
    ]);
    const area = page.get("[data-status-area]").text();
    expect(area.indexOf("Battery at 5%")).toBeLessThan(area.indexOf("refused the shutter"));
    expect(page.get("[data-status-area] [role='status']").text()).toContain("refused the shutter");
  });

  it("shows zero rather than hiding it", async () => {
    const { page } = await setup();
    settings().value = { remaining_time: 0 };
    device().value = {
      storage_state: { free_space: 0, total_space: 128e9 },
      battery_status: { battery_level: 0 },
    };
    await nextTick();
    const readouts = page.get("[data-readouts]").text();
    expect(readouts).toContain("0 min left");
    expect(readouts).toContain("0.0 GB");
    expect(readouts).toContain("0%");
  });

  it("leaves the format to the settings under the picture", async () => {
    const { page } = await setup();
    settings().value = { record_resolution: "RES_3840_2160P30" };
    const mode = useState<string>("camera-capture-mode");
    for (const id of ["video", "pano"]) {
      mode.value = id;
      await nextTick();
      expect(page.get("[data-readouts]").text()).not.toContain("3840×2160");
    }
  });
});

describe("the camera page's preview", () => {
  const button = (name: string) =>
    page!.findAll("button").find((element) => element.text().trim() === name);

  it("can be called off while it starts", async () => {
    const { page, live } = await setup({ liveViewStart: () => new Promise(() => {}) });
    expect(page.text()).toContain("Starting preview");
    await button("Cancel")!.trigger("click");
    await settle();
    expect(live.starting.value).toBe(false);
    expect(button("Start preview")).toBeDefined();
  });

  it("says once that the picture stopped, with a way to get it back", async () => {
    const { page, transport, live } = await setup();
    live.active.value = true;
    live.stall("The preview stopped.");
    await settle();
    expect(page.text().split("The preview stopped.")).toHaveLength(2);
    const starts = vi.mocked(transport.liveViewStart).mock.calls.length;
    await button("Retry")!.trigger("click");
    await settle();
    expect(vi.mocked(transport.liveViewStart).mock.calls.length).toBe(starts + 1);
  });

  it("says how to steer and focus until someone has focused", async () => {
    const { page, live } = await setup({
      probeOscPreview: async () => "http://127.0.0.1:1/preview.mjpeg",
    });
    const readouts = () => page.get("[data-readouts]").text();
    expect(readouts()).not.toContain("right-drag to focus");
    live.hasFrame.value = true;
    await nextTick();
    expect(readouts()).toContain("right-drag to focus");
    useFocusLearned().value = true;
    await nextTick();
    expect(readouts()).not.toContain("right-drag to focus");
    useFocusLearned().value = false;
  });

  it("keeps the webcam switch in reach without a panel for it", async () => {
    const { page } = await setup();
    const toggle = page.get('button[aria-label="Webcam mode"]');
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(page.find('section[aria-label="Webcam mode"]').exists()).toBe(false);
  });
});
