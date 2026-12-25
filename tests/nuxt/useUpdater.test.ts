import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const { checkUpdate, relaunch } = vi.hoisted(() => ({
  checkUpdate: vi.fn(),
  relaunch: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: checkUpdate }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));

function fakeUpdate() {
  return { version: "9.9.9", download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
}

describe("one updater for the sidebar and Settings", () => {
  beforeEach(() => {
    setCameraTransport(makeFakeTransport());
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    checkUpdate.mockReset();
    relaunch.mockClear();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("installs from one place what the other found, once", async () => {
    const settings = await mountComposable(useUpdater);
    const banner = await mountComposable(useUpdater);
    const update = fakeUpdate();
    checkUpdate.mockResolvedValue(update);

    await settings.check();
    expect(banner.phase.value).toBe("available");
    await Promise.all([banner.install(), settings.install()]);

    expect(update.download).toHaveBeenCalledTimes(1);
    expect(update.install).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledTimes(1);
  });

  it("answers a manual check from the silent one already running", async () => {
    const settings = await mountComposable(useUpdater);
    const banner = await mountComposable(useUpdater);
    let answer!: (update: null) => void;
    checkUpdate.mockReturnValue(new Promise((resolve) => (answer = resolve)));

    const silent = banner.check(true);
    const manual = settings.check();
    await vi.waitFor(() => expect(checkUpdate).toHaveBeenCalled());
    expect(settings.phase.value).toBe("checking");
    answer(null);
    await Promise.all([silent, manual]);

    expect(checkUpdate).toHaveBeenCalledTimes(1);
    expect(settings.phase.value).toBe("uptodate");
  });

  it("keeps what Settings shows when a silent check finds nothing or fails", async () => {
    const updater = await mountComposable(useUpdater);
    checkUpdate.mockRejectedValue("offline");
    await updater.check();
    expect(updater.phase.value).toBe("error");

    checkUpdate.mockResolvedValue(null);
    await updater.check(true);
    expect(updater.phase.value).toBe("error");

    await updater.check();
    expect(updater.phase.value).toBe("uptodate");
    checkUpdate.mockRejectedValue("offline");
    await updater.check(true);
    expect(updater.phase.value).toBe("uptodate");
  });

  it("leaves a download alone when a silent check starts or finishes during it", async () => {
    const updater = await mountComposable(useUpdater);
    const update = fakeUpdate();
    let finish!: () => void;
    update.download.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    checkUpdate.mockResolvedValue(update);
    await updater.check();

    let answer!: (update: unknown) => void;
    checkUpdate.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const late = updater.check(true);
    await vi.waitFor(() => expect(checkUpdate).toHaveBeenCalledTimes(2));
    const install = updater.install();
    await flushPromises();
    answer(fakeUpdate());
    await late;
    await updater.check(true);

    expect(updater.phase.value).toBe("downloading");
    expect(checkUpdate).toHaveBeenCalledTimes(2);
    finish();
    await install;
    expect(update.install).toHaveBeenCalledTimes(1);
  });
});
