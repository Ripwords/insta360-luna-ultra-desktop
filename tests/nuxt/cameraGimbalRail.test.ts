import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { UApp } from "#components";
import CameraGimbalRail from "~/components/CameraGimbalRail.vue";
import type { ProtoObject } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";

let page: Awaited<ReturnType<typeof mountSuspended>> | undefined;

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function setup() {
  const transport = makeFakeTransport();
  setCameraTransport(transport);
  useState<string>("camera-status").value = "connected";
  useState<boolean>("liveview-active").value = true;
  useState<boolean>("liveview-has-frame").value = true;
  page = await mountSuspended(
    defineComponent({
      render: () => h(UApp, () => h(CameraGimbalRail)),
    }),
    { attachTo: document.body },
  );
  await settle();
  useState<ProtoObject>("camera-settings").value = {
    gimbal_options: { gimbal_mode: 2, gimbal_follow_speed: 1 },
    af_mode: "AF_CONTINUOUS",
    metering_mode: "METERING_MATRIX",
  };
  await settle();
  return { page, transport };
}

const trigger = (name: string) =>
  document.body.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!;

async function open(name: string) {
  trigger(name).focus();
  trigger(name).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.waitFor(() => expect(document.body.querySelector('[role="menu"]')).not.toBeNull());
  await settle();
}

const radios = () =>
  [...document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].map((item) => ({
    item,
    label: item.textContent?.trim(),
    checked: item.getAttribute("aria-checked"),
    disabled: item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled"),
  }));

const item = (text: string) =>
  [...document.body.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((el) =>
    el.textContent?.includes(text),
  )!;

afterEach(() => {
  page?.unmount();
  page = undefined;
  resetCameraTransport();
  document.body.innerHTML = "";
  clearNuxtState(undefined, { reset: true });
});

describe("CameraGimbalRail", () => {
  it("offers one choice per group, with the camera's own marked", async () => {
    await setup();
    await open("Gimbal mode and speed");
    expect(radios().map(({ label, checked }) => [label, checked])).toEqual([
      ["Follow", "true"],
      ["Pitch lock", "false"],
      ["FPV", "false"],
      ["FPV-V", "false"],
      ["Lock", "false"],
      ["Slow", "true"],
      ["Medium", "false"],
      ["Fast", "false"],
    ]);
  });

  it.each([
    [4, "FPV-V"],
    [5, "Lock"],
  ])("marks gimbal mode %i as %s", async (gimbal_mode, label) => {
    await setup();
    useState<ProtoObject>("camera-settings").value = {
      gimbal_options: { gimbal_mode, gimbal_follow_speed: 3 },
    };
    await settle();
    await open("Gimbal mode and speed");
    const marked = radios().filter(({ checked }) => checked === "true");
    expect(marked.map((radio) => radio.label)).toEqual([label, "Fast"]);
  });

  it("will not change the gimbal mode while something else steers, and says why", async () => {
    await setup();
    const gimbal = useGimbal();
    await gimbal.claim("tracking");
    await open("Gimbal mode and speed");
    expect(radios().map((radio) => radio.disabled)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(document.body.querySelector('[role="menu"]')!.textContent).toContain(
      gimbal.modeLock.value,
    );
    gimbal.yieldOwner("tracking");
  });

  it("says when the camera kept another setting", async () => {
    await setup();
    await open("Gimbal mode and speed");
    item("FPV").click();
    await settle();
    const { setPending, setStatus } = useFieldWrites();
    setPending("gimbal_options", "writing");
    await nextTick();
    expect(page!.find('[role="status"]').text()).toContain("Changing gimbal mode");
    useState<ProtoObject>("camera-settings").value = { gimbal_options: { gimbal_mode: 2 } };
    setPending("gimbal_options", null);
    setStatus("gimbal_options", { outcome: "differs" });
    await nextTick();
    expect(page!.find('[role="status"]').text()).toContain("Camera kept Follow");
  });

  it("offers nothing to place before there is a picture", async () => {
    await setup();
    useState<boolean>("liveview-has-frame").value = false;
    await open("Track a subject");
    expect(item("Draw a box").hasAttribute("data-disabled")).toBe(true);
    expect(item("Let the camera pick").hasAttribute("data-disabled")).toBe(false);
  });
});
