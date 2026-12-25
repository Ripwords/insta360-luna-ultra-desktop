import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import { defineComponent, h } from "vue";
import { UApp } from "#components";
import AppShell from "~/components/AppShell.vue";
import CameraImage from "~/components/CameraImage.vue";
import MediaPreview from "~/components/MediaPreview.vue";
import VideoThumb from "~/components/VideoThumb.vue";
import WatermarkCanvas from "~/components/WatermarkCanvas.vue";
import WebcamPanel from "~/components/WebcamPanel.vue";
import WebcamSwitch from "~/components/WebcamSwitch.vue";
import { setCameraQueueHeld } from "~/utils/cameraQueue";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import type { DownloadEntry, WebcamStatus } from "~/types/media";
import { makeDownloadEntry, makeMediaItem } from "../helpers/media";

const PAUSED = '[aria-label="Paused while webcam mode is on"]';

describe("camera traffic while webcam mode holds the queue", () => {
  afterEach(() => {
    setCameraQueueHeld(false);
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(["webcam-enabled", "webcam-status", "webcam-error"], { reset: true });
  });

  it("shows a still paused placeholder on a thumbnail instead of a spinner", async () => {
    setCameraTransport(makeFakeTransport());
    setCameraQueueHeld(true);
    const tile = await mountSuspended(CameraImage, {
      props: { src: "http://127.0.0.1/DCIM/held-thumb.jpg", alt: "held" },
    });

    expect(tile.find(PAUSED).exists()).toBe(true);
    expect(tile.find(".animate-spin").exists()).toBe(false);
  });

  it("shows the paused placeholder on a video thumbnail", async () => {
    setCameraTransport(makeFakeTransport());
    setCameraQueueHeld(true);
    const tile = await mountSuspended(VideoThumb, {
      props: { src: "http://127.0.0.1/DCIM/held.mp4", eager: true },
    });

    expect(tile.find(PAUSED).exists()).toBe(true);
    expect(tile.find(".animate-spin").exists()).toBe(false);
  });

  it("does not fetch the watermark sample until the hold is released", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);
    setCameraQueueHeld(true);
    const canvas = await mountSuspended(WatermarkCanvas, {
      props: { src: "http://127.0.0.1/DCIM/sample.jpg" },
    });

    expect(transport.fetch).not.toHaveBeenCalled();
    expect(canvas.find(PAUSED).exists()).toBe(true);

    setCameraQueueHeld(false);
    await nextTick();
    expect(transport.fetch).toHaveBeenCalledTimes(1);
  });

  it("does not point the preview's video at the camera while held", async () => {
    setCameraTransport(makeFakeTransport());
    setCameraQueueHeld(true);
    await mountSuspended(MediaPreview, {
      props: {
        open: true,
        item: makeMediaItem({ name: "VID_0001.mp4", type: "video", ext: "mp4" }),
        hasPrev: false,
        hasNext: false,
      },
    });

    expect(document.body.querySelector("video")).toBeNull();
    expect(document.body.querySelector(PAUSED)).not.toBeNull();

    setCameraQueueHeld(false);
    await nextTick();
    expect(document.body.querySelector("video")).not.toBeNull();
  });

  it("disables the preview's download buttons when downloads are disabled", async () => {
    setCameraTransport(makeFakeTransport());
    await mountSuspended(MediaPreview, {
      props: {
        open: true,
        item: makeMediaItem(),
        hasPrev: false,
        hasNext: false,
        downloadDisabled: true,
      },
    });

    const downloads = [...document.body.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("Download"),
    );
    expect(downloads.length).toBeGreaterThan(0);
    for (const button of downloads) expect(button.disabled).toBe(true);
  });
});

const TOGGLE = 'button[aria-label="Webcam mode"]';

describe("WebcamPanel", () => {
  let mounted: { unmount(): void } | undefined;

  async function mountPanel() {
    const panel = await mountSuspended(
      defineComponent({ render: () => h(UApp, () => [h(WebcamSwitch), h(WebcamPanel)]) }),
    );
    mounted = panel;
    return panel;
  }

  afterEach(() => {
    mounted?.unmount();
    setCameraQueueHeld(false);
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(undefined, { reset: true });
  });

  it("turns webcam mode on and off from one icon that says which it is", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);
    const panel = await mountPanel();
    const toggle = panel.get(TOGGLE);
    expect(toggle.text()).toBe("");
    expect(toggle.attributes("aria-pressed")).toBe("false");

    await toggle.trigger("click");
    expect(toggle.attributes("aria-pressed")).toBe("true");
    expect(transport.webcamStart).toHaveBeenCalledTimes(1);

    await toggle.trigger("click");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(transport.webcamStop).toHaveBeenCalled();
  });

  it("does nothing while webcam mode is still stopping", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);
    const panel = await mountPanel();
    useState<string | null>("webcam-stop").value = "stopping";
    await nextTick();
    const toggle = panel.get(TOGGLE);
    expect(toggle.attributes("aria-disabled")).toBe("true");
    await toggle.trigger("click");
    expect(transport.webcamStart).not.toHaveBeenCalled();
  });

  it("explains the OBS setup in the app instead of linking out", async () => {
    setCameraTransport(makeFakeTransport());
    useState<boolean>("webcam-enabled").value = true;
    const panel = await mountPanel();

    expect(panel.find("a").exists()).toBe(false);
    const toggle = panel.findAll("button").find((b) => b.text().includes("Set up OBS"));
    expect(toggle).toBeDefined();
    await toggle!.trigger("click");
    await vi.dynamicImportSettled();
    await nextTick();

    const text = document.body.querySelector('[role="dialog"]')?.textContent ?? "";
    expect(text).toContain("choose Browser");
    expect(text).toContain("into URL");
    expect(text).not.toContain("Media Source");
    expect(text).toContain("Start Virtual Camera");
  });

  it("says to wait for the downloads and links to them", async () => {
    setCameraTransport(makeFakeTransport());
    useState<DownloadEntry[]>("download-queue").value = [makeDownloadEntry({ id: "a" })];
    const panel = await mountPanel();
    await panel.find(TOGGLE).trigger("click");
    await nextTick();
    expect(panel.text()).toContain("once your downloads are done");
    expect(panel.find('a[href="/downloads"]').exists()).toBe(true);

    useState<DownloadEntry[]>("download-queue").value = [];
    await nextTick();
    expect(panel.find('a[href="/downloads"]').exists()).toBe(false);
  });

  it("claims a viewer only when something is receiving the picture", async () => {
    setCameraTransport(makeFakeTransport());
    useState<boolean>("webcam-enabled").value = true;
    const status = useState<WebcamStatus | null>("webcam-status");
    const streaming: WebcamStatus = {
      state: "streaming",
      url: "http://127.0.0.1:1/webcam.ts",
      codec: "H.264",
      width: 1920,
      height: 1080,
      clients: 0,
      secondsSinceFrame: 0,
    };
    status.value = streaming;
    const panel = await mountPanel();
    expect(panel.find('[role="status"]').text()).toContain("Ready for OBS");
    status.value = { ...streaming, clients: 1 };
    await nextTick();
    expect(panel.find('[role="status"]').text()).toContain("being received");
  });

  it("offers another try when the stop is not certain", async () => {
    const transport = makeFakeTransport();
    setCameraTransport(transport);
    const panel = await mountPanel();
    useState<string | null>("webcam-stop").value = "uncertain";
    await nextTick();
    const again = panel.findAll("button").find((b) => b.text().includes("Try again"));
    await again!.trigger("click");
    expect(transport.webcamStop).toHaveBeenCalledTimes(1);
  });
});

describe("Camera nav item", () => {
  afterEach(() => {
    resetCameraTransport();
    clearNuxtState(["webcam-enabled"], { reset: true });
  });

  it("carries a labelled webcam indicator only while webcam mode is on", async () => {
    setCameraTransport(makeFakeTransport());
    // UApp provides the tooltip context the sidebar's tooltips need.
    const shell = await mountSuspended(
      defineComponent({ render: () => h(UApp, () => h(AppShell)) }),
    );
    // The sidebar starts collapsed: a dot on the icon, and the state in the link's name.
    const indicator = () => {
      const link = shell.find('nav a[href="/camera"]');
      const dot = link.find('[data-slot="linkLeadingChip"] [data-slot="base"]').exists();
      return dot && link.attributes("aria-label") === "Camera, webcam mode on";
    };
    expect(indicator()).toBe(false);

    useState<boolean>("webcam-enabled").value = true;
    await nextTick();
    expect(indicator()).toBe(true);
  });
});
