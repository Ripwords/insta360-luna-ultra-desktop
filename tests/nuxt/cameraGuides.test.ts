import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { UApp } from "#components";
import CameraGuideMenu from "~/components/CameraGuideMenu.vue";
import CameraGuides from "~/components/CameraGuides.vue";
import { GUIDES, guideShape } from "~/utils/guides";

vi.mock("@vueuse/core", async (original) => ({
  ...(await original<typeof import("@vueuse/core")>()),
  useElementSize: () => ({ width: ref(160), height: ref(160) }),
}));

let page: Awaited<ReturnType<typeof mountSuspended>> | undefined;

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
const item = (text: string) => items().find((el) => el.textContent?.includes(text));

async function setup() {
  page = await mountSuspended(
    defineComponent({ render: () => h(UApp, () => [h(CameraGuides), h(CameraGuideMenu)]) }),
    { attachTo: document.body },
  );
}

function showPicture() {
  useFrameSize().value = { width: 1920, height: 1080 };
  useState("liveview-has-frame").value = true;
}

const trigger = () => document.body.querySelector<HTMLElement>('button[aria-label^="Grid"]')!;

async function openMenu() {
  const button = trigger();
  button.focus();
  button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await vi.waitFor(() => expect(item("Rule of thirds")).toBeDefined());
  await settle();
}

describe("composition grids", () => {
  beforeEach(() => {
    localStorage.clear();
    clearNuxtState();
  });
  afterEach(() => {
    page?.unmount();
    page = undefined;
  });

  it("draws the chosen grid on the picture and remembers it", async () => {
    await setup();
    showPicture();
    await settle();
    expect(page!.find("[data-guide]").exists()).toBe(false);
    expect(trigger().getAttribute("aria-label")).toBe("Grid: None");

    await openMenu();
    expect(item("None")?.getAttribute("aria-checked")).toBe("true");
    item("Rule of thirds")!.click();
    await settle();

    const guide = page!.find("[data-guide]");
    expect(guide.attributes("data-guide")).toBe("thirds");
    expect(guide.element.style.top).toBe("35px");
    expect(guide.element.style.height).toBe("90px");
    expect(localStorage.getItem("luna-guide-v1")).toContain("thirds");
    expect(trigger().getAttribute("aria-label")).toBe("Grid: Rule of thirds");
  });

  it("draws nothing without a picture", async () => {
    useGuides().choose("thirds");
    await setup();
    useFrameSize().value = null;
    await settle();
    expect(page!.find("[data-guide]").exists()).toBe(false);
  });

  it("goes away when the picture stops, though its size is still known", async () => {
    useGuides().choose("thirds");
    await setup();
    showPicture();
    await settle();
    expect(page!.find("[data-guide]").exists()).toBe(true);
    useState("liveview-has-frame").value = false;
    await settle();
    expect(page!.find("[data-guide]").exists()).toBe(false);
  });

  it("offers to turn the spiral only while it is on, and keeps the menu open", async () => {
    await setup();
    await openMenu();
    expect(item("Turn the spiral")).toBeUndefined();
    useGuides().choose("spiral");
    await settle();
    item("Turn the spiral")!.click();
    await settle();
    expect(useGuides().turn.value).toBe(1);
    expect(item("Turn the spiral")).toBeDefined();
  });

  it("previews each guide with the lines it draws, and turns the spiral's live", async () => {
    await setup();
    useGuides().choose("spiral");
    await openMenu();
    const preview = (label: string) => item(label)!.querySelector('svg[aria-hidden="true"]');
    for (const { value, label } of GUIDES) {
      const { lines, curve } = guideShape(value);
      const drawn = [...preview(label)!.querySelectorAll("path")].map((el) => el.getAttribute("d"));
      expect(drawn, label).toEqual([lines, curve].filter(Boolean));
      expect(item(label)!.textContent?.trim()).toBe(label);
    }
    const turned = () => preview("Fibonacci spiral")!.querySelector("g")!.getAttribute("transform");
    const before = turned();
    item("Turn the spiral")!.click();
    await settle();
    expect(turned()).not.toBe(before);
  });

  it("starts with none when what was stored makes no sense", () => {
    localStorage.setItem("luna-guide-v1", '{"guide":"nonsense","turn":9}');
    expect(useGuides().guide.value).toBe("off");
    expect(useGuides().turn.value).toBe(0);
  });
});
