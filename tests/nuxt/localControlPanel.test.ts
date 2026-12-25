import { mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import LocalControlPanel from "~/components/LocalControlPanel.vue";
import { resetDesktopBridge, setDesktopBridge, type DesktopBridge } from "~/utils/desktop";
import {
  CONTROL_ABILITIES,
  DEFAULT_CONTROL_PORT,
  controlAddresses,
  mcpAddress,
  mcpConfig,
} from "~/utils/localControl";
import { makeFakeDesktop } from "../helpers/fakeDesktop";

const port = DEFAULT_CONTROL_PORT;
const address = mcpAddress(port);
const inUse = "Another app is using this port.";
let unmount: () => void;

async function mountPanel(overrides: Partial<DesktopBridge> = {}) {
  const { desktop } = makeFakeDesktop(overrides);
  setDesktopBridge(desktop);
  const panel = await mountSuspended(LocalControlPanel);
  unmount = () => panel.unmount();
  const toggle = async () => {
    await panel.get('[role="switch"]').trigger("click");
    await flushPromises();
  };
  const disclosure = (name: string) => {
    const item = panel.findAll("details").find((item) => item.get("summary").text() === name);
    expect(item).toBeDefined();
    return item!.element;
  };
  const submit = async (value?: string) => {
    if (value !== undefined) await panel.get('input[name="port"]').setValue(value);
    await panel.get("form").trigger("submit");
    await flushPromises();
  };
  return { panel, desktop, toggle, disclosure, submit };
}

afterEach(() => {
  unmount();
  resetDesktopBridge();
  localStorage.removeItem("local-control");
  clearNuxtState(undefined, { reset: true });
  vi.restoreAllMocks();
});

describe("Local control in Settings", () => {
  it("hides the section outside the desktop app", async () => {
    const { panel } = await mountPanel({ available: false });
    expect(panel.find("section").exists()).toBe(false);
  });

  it("starts with just a heading, description and switch, and returns there after stopping", async () => {
    const { panel, toggle } = await mountPanel();
    const off = () => {
      expect(panel.get("h2").text()).toBe("Local control");
      expect(panel.text()).toBe("Local controlLet other apps on this computer control the camera.");
      expect(panel.get('[role="switch"]').attributes("aria-checked")).toBe("false");
      expect(panel.find("details, input, code").exists()).toBe(false);
    };
    off();
    await toggle();
    expect(panel.text()).toContain(address);
    await toggle();
    off();
  });

  it("announces startup without offering an address before it works", async () => {
    let finish!: () => void;
    const { panel, toggle } = await mountPanel({
      controlStart: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    });
    await toggle();
    expect(panel.get('[role="status"]').text()).toContain("Starting");
    expect(panel.get('[role="switch"]').attributes("disabled")).toBeDefined();
    expect(panel.text()).not.toContain(address);
    finish();
    await flushPromises();
    expect(panel.get('[role="status"]').text()).toContain("ready");
    expect(panel.text()).toContain(address);
  });

  it("leads with the live address and explains access, capabilities and preview requirements", async () => {
    const { panel, toggle, disclosure } = await mountPanel();
    await toggle();
    expect(panel.get("code").text()).toBe(address);
    expect(panel.text()).toContain("AI assistant");
    expect(panel.text()).toMatch(/only apps on this computer/i);
    expect(panel.text()).toMatch(/no password/i);
    expect(panel.text()).toMatch(/any of them can control the camera/i);
    expect(panel.text()).toContain("delete or download");
    expect(panel.text()).toMatch(/preview.*Camera page/);
    for (const ability of CONTROL_ABILITIES) expect(panel.text()).toContain(ability);
    expect(disclosure("Buttons and scripts").open).toBe(false);
    expect(disclosure("Advanced").open).toBe(false);
    expect(panel.findAll('[role="status"]')).toHaveLength(1);
  });

  it("copies the exact address, setup or individual script URL with feedback on the chosen button", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const { panel, toggle, disclosure } = await mountPanel();
    await toggle();
    disclosure("Buttons and scripts").open = true;
    const copy = async (label: string, expected: string) => {
      const button = panel.get(`button[aria-label="Copy ${label}"]`);
      await button.trigger("click");
      await flushPromises();
      expect(write).toHaveBeenLastCalledWith(expected);
      expect(button.html()).toContain("lucide:check");
      expect(panel.get('[role="status"]').text()).toMatch(/copied/i);
    };
    await copy("MCP address", address);
    await copy("JSON setup", mcpConfig(port));
    for (const entry of controlAddresses(port)) {
      expect(panel.text()).toContain(`${entry.method} ${entry.url}`);
      await copy(entry.label, entry.url);
    }
  });

  it("offers manual copying when the clipboard refuses, then clears the failure on success", async () => {
    vi.spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Denied"))
      .mockResolvedValue(undefined);
    const { panel, toggle } = await mountPanel();
    await toggle();
    const button = panel.get('button[aria-label="Copy JSON setup"]');
    await button.trigger("click");
    await flushPromises();
    expect(panel.get('[role="status"]').text()).toMatch(/could not copy/i);
    expect(panel.text()).toContain("mcpServers");
    await button.trigger("click");
    await flushPromises();
    expect(panel.text()).not.toContain("mcpServers");
    expect(panel.text()).not.toMatch(/could not copy/i);
  });

  it("opens the port after a failed start and retries the same setting", async () => {
    const start = vi.fn().mockRejectedValueOnce(inUse).mockResolvedValue(undefined);
    const { panel, toggle, disclosure, submit } = await mountPanel({ controlStart: start });
    await toggle();
    expect(panel.text()).toContain(inUse);
    expect(panel.text()).toContain("Try again");
    expect(panel.text()).not.toContain(address);
    expect(disclosure("Advanced").open).toBe(true);
    await submit();
    expect(start).toHaveBeenNthCalledWith(2, port);
    expect(panel.text()).toContain(address);
    expect(panel.text()).not.toContain(inUse);
  });

  it("keeps the old address usable and the attempted port editable after a failed change", async () => {
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(inUse);
    const { panel, toggle, disclosure, submit } = await mountPanel({ controlStart: start });
    await toggle();
    disclosure("Advanced").open = true;
    await submit("18001");
    expect(panel.text()).toContain(inUse);
    expect(panel.text()).toMatch(/still (works|active|running)/i);
    expect(panel.get("code").text()).toBe(address);
    expect(panel.get("input").element.value).toBe("18001");
    await panel.get('button[aria-label="Copy MCP address"]').trigger("click");
    expect(write).toHaveBeenCalledWith(address);
    await submit("18002");
    expect(panel.get("code").text()).toBe(mcpAddress(18002));
    expect(panel.text()).not.toContain(inUse);
  });

  it.each(["80", "65536", "1e4"])(
    "leaves invalid port %s in place for correction without restarting",
    async (invalid) => {
      const { panel, desktop, toggle, disclosure, submit } = await mountPanel();
      await toggle();
      disclosure("Advanced").open = true;
      await submit(invalid);
      expect(panel.text()).toContain("1024");
      expect(panel.get("input").element.value).toBe(invalid);
      expect(desktop.controlStart).toHaveBeenCalledTimes(1);
      expect(panel.get("code").text()).toBe(address);
      await submit(String(port));
      expect(panel.text()).not.toContain("1024");
    },
  );

  it("shows a failed stop even with the switch off and allows another stop attempt", async () => {
    const stop = vi.fn().mockRejectedValueOnce("Stop failed.").mockResolvedValue(undefined);
    const { panel, toggle } = await mountPanel({ controlStop: stop });
    await toggle();
    await toggle();
    expect(panel.get('[role="switch"]').attributes("aria-checked")).toBe("false");
    expect(panel.text()).toContain("Stop failed.");
    expect(panel.text()).not.toContain(address);
    await panel.get("button:not([role=switch])").trigger("click");
    await flushPromises();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(panel.text()).not.toContain("Stop failed.");
  });
});
