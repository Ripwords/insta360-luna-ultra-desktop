import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, type Component } from "vue";
import { mockComponent, mountSuspended } from "@nuxt/test-utils/runtime";
import { UApp } from "#components";
import CameraPage from "~/pages/camera.vue";
import GalleryPage from "~/pages/gallery.vue";
import SettingsPage from "~/pages/settings.vue";
import CameraStatusChip from "~/components/CameraStatusChip.vue";
import type { ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

// Draws with WebGL, which the test DOM has not got
mockComponent("LunaModel", { render: () => null });

let mounted: { unmount(): void }[] = [];

async function mountIt(component: Component) {
  const page = await mountSuspended(defineComponent({ render: () => h(UApp, () => h(component)) }));
  mounted.push(page);
  return page;
}

const button = (page: Awaited<ReturnType<typeof mountIt>>, label: string) =>
  page.findAll("button").find((b) => b.text() === label);

function drop() {
  useState<boolean>("camera-want-connection").value = true;
  useState<string>("camera-status").value = "disconnected";
}

afterEach(async () => {
  for (const page of mounted) page.unmount();
  mounted = [];
  await (await mountComposable(() => useCamera())).disconnect();
  resetCameraTransport();
  localStorage.removeItem("luna-camera-host");
  document.body.innerHTML = "";
  clearNuxtState(undefined, { reset: true });
});

describe("while an established connection is coming back", () => {
  it.each([
    ["Camera", CameraPage],
    ["Gallery", GalleryPage],
    ["Settings", SettingsPage],
  ])("the %s page says so and offers Cancel, not a new setup", async (_, component) => {
    setCameraTransport(makeFakeTransport());
    const camera = await mountComposable(() => useCamera());
    drop();
    const page = await mountIt(component);
    expect(page.text()).toContain("Reconnecting");
    expect(page.text()).not.toContain("Connect camera");
    expect(page.text()).not.toContain("No camera connected");

    await button(page, "Cancel")!.trigger("click");
    await nextTick();
    expect(camera.reconnecting.value).toBe(false);
    expect(page.text()).not.toContain("Reconnecting");
  });

  it("the status chip says so too", async () => {
    setCameraTransport(makeFakeTransport());
    drop();
    expect((await mountIt(CameraStatusChip)).text()).toContain("Reconnecting");
  });
});

describe("the camera page without a camera", () => {
  const open = async () => {
    const page = await mountSuspended(
      defineComponent({ render: () => h(UApp, () => h(CameraPage)) }),
      { global: { stubs: { transition: false } } },
    );
    mounted.push(page);
    return page;
  };
  const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  const connectScreen = (page: Awaited<ReturnType<typeof open>>) =>
    page.find<HTMLElement>("[data-connect-text]");

  it("connects by itself and opens onto the viewfinder", async () => {
    let answer!: () => void;
    const found = new Promise<void>((resolve) => (answer = resolve));
    const { connect } = makeFakeTransport();
    const transport = makeFakeTransport({
      connect: vi.fn(async (host: string) => {
        await found;
        return connect(host);
      }),
    });
    setCameraTransport(transport);
    const page = await open();
    expect(page.text()).toContain("Looking for your Luna Ultra");
    answer();
    await settle();
    expect(transport.connect).toHaveBeenCalledTimes(1);
    expect(page.find('[aria-label="Capture mode"]').exists()).toBe(true);
  });

  it("offers Connect after a deliberate disconnect, even just after connecting", async () => {
    setCameraTransport(makeFakeTransport());
    const page = await open();
    await settle(1200);
    await page.find('button[aria-label="Disconnect camera"]').trigger("click");
    await settle(1200);
    expect(connectScreen(page).exists()).toBe(true);
    expect(page.text()).toContain("Luna Ultra disconnected");
    expect(button(page, "Connect camera")).toBeDefined();
  });
});

describe("the camera address", () => {
  it("is checked before anything is saved or connected", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);
    const page = await mountIt(SettingsPage);
    const input = page.find('input[name="host"]');

    await input.setValue("10.0.0.5:8080");
    await button(page, "Connect camera")!.trigger("click");
    await nextTick();
    expect(page.text()).toContain("Leave out the port");
    expect(transport.connect).not.toHaveBeenCalled();
    expect(localStorage.getItem("luna-camera-host")).toBeNull();

    await input.setValue("http://10.0.0.5/");
    await button(page, "Connect camera")!.trigger("click");
    await nextTick();
    expect(transport.connect).toHaveBeenCalledWith("10.0.0.5");
  });

  it("goes back to the usual one when cleared", async () => {
    setCameraTransport(makeFakeTransport());
    const page = await mountIt(SettingsPage);
    const input = page.find<HTMLInputElement>('input[name="host"]');
    input.element.value = "";
    await input.trigger("input");
    await input.trigger("change");
    await nextTick();
    expect(input.element.value).toBe("192.168.42.1");
  });
});

describe("the camera's details in Settings", () => {
  it("shows battery and storage, zero included", async () => {
    setCameraTransport(makeFakeTransport());
    const camera = await mountComposable(() => useCamera());
    await camera.connect();
    const page = await mountIt(SettingsPage);
    await new Promise((resolve) => setTimeout(resolve, 0));
    useState<ProtoObject>("camera-device-options").value = {
      battery_status: { battery_scale: 100 },
      storage_state: { total_space: 128e9, card_state: "STOR_CS_NOSPACE" },
    };
    await nextTick();
    expect(page.text()).toContain("0%");
    expect(page.text()).toContain("0.0 GB free of 128.0 GB");
  });
});
