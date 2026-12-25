import { mockComponent, mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { UApp } from "#components";
import GalleryPage from "~/pages/gallery.vue";
import type { MediaItem } from "~/types/media";
import { encodeMessage, MSG } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { makeMediaItem } from "../helpers/media";
import { mountComposable } from "./harness";

// Loads the picture itself, which is not what is tested here
mockComponent("MediaTile", { render: () => null });

const TAKE_PICTURE = 3;
const START_CAPTURE = 4;
const STOP_CAPTURE = 5;
const GET_CURRENT_CAPTURE_STATUS = 15;

const file = (name: string) => makeMediaItem({ name });

/** A camera with files on it, which records when it is told to or by its own button. */
function camera() {
  const cam = { files: [file("IMG_0001.jpg")], state: "NOT_CAPTURE", offline: false };
  const answer = <T>(value: T): T => {
    if (cam.offline) throw new Error("no answer");
    return value;
  };
  const transport = makeFakeTransport({
    // Every listing builds its items anew
    listMedia: vi.fn(async () => answer(cam.files.map((item): MediaItem => ({ ...item })))),
    countMedia: vi.fn(async () => answer(cam.files.length)),
    command: vi.fn(async (code: number) => {
      if (code === START_CAPTURE) cam.state = "NORMAL_CAPTURE";
      if (code === STOP_CAPTURE) cam.state = "NOT_CAPTURE";
      return code === GET_CURRENT_CAPTURE_STATUS
        ? encodeMessage(MSG.GetCurrentCaptureStatusResp, { status: { state: cam.state } })
        : new Uint8Array(0);
    }),
  });
  setCameraTransport(transport);
  return Object.assign(cam, {
    transport,
    listings: () => vi.mocked(transport.listMedia).mock.calls.length,
  });
}

const mounted: { unmount(): void }[] = [];
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function openGallery() {
  const page = await mountSuspended(
    defineComponent({ render: () => h(UApp, () => h(GalleryPage)) }),
  );
  mounted.push(page);
  await wait(10);
  return page;
}

async function connect() {
  const app = await mountComposable(() => ({ ...useCamera(), gallery: useGallery() }));
  await app.connect();
  return app;
}

/** The controls of the camera page, which are gone once the user leaves it. */
async function cameraPage() {
  let capture!: ReturnType<typeof useCameraCapture>;
  const page = await mountSuspended(
    defineComponent({
      setup() {
        capture = useCameraCapture();
        return () => null;
      },
    }),
  );
  await wait(10);
  return { capture, leave: () => page.unmount() };
}

describe("the gallery after a capture", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    for (const page of mounted.splice(0)) page.unmount();
    await (await mountComposable(() => useCamera())).disconnect();
    await wait(60_000);
    vi.useRealTimers();
    resetCameraTransport();
    document.body.innerHTML = "";
    clearNuxtState(undefined, { reset: true });
  });

  it("shows a recording that was stopped just before going there", async () => {
    const cam = camera();
    await connect();
    const { capture, leave } = await cameraPage();
    await capture.start();
    await wait(1000);
    expect(capture.phase.value).toBe("recording");
    await capture.stop();
    leave();
    cam.files.unshift(file("VID_0002.mp4"));

    const page = await openGallery();
    await wait(1000);
    expect(page.text()).toContain("2 files");
  });

  it("shows a photo the camera takes seconds to write", async () => {
    const cam = camera();
    await connect();
    const { capture, leave } = await cameraPage();
    await capture.selectMode("photo");
    capture.modeId.value = "photo";
    expect(await capture.shoot()).toBeNull();
    expect(cam.transport.command).toHaveBeenCalledWith(TAKE_PICTURE, expect.anything());
    leave();
    const page = await openGallery();
    expect(page.text()).toContain("1 file");
    await wait(4000);
    cam.files.unshift(file("IMG_0002.jpg"));
    await wait(3000);
    expect(page.text()).toContain("2 files");
  });

  it("follows a recording made with the camera's own button while it is open", async () => {
    const cam = camera();
    await connect();
    const page = await openGallery();
    cam.state = "NORMAL_CAPTURE";
    // The unfinished file already counts, so the number does not change at the end
    cam.files.unshift(file("VID_0002.mp4"));
    await wait(5000);
    const during = cam.listings();
    await wait(20_000);
    expect(cam.listings()).toBe(during);
    cam.state = "NOT_CAPTURE";
    await wait(2000);
    expect(cam.listings()).toBeGreaterThan(during);
    expect(page.text()).toContain("2 files");
  });

  it("notices a photo too quick to be seen being taken", async () => {
    const cam = camera();
    await connect();
    const page = await openGallery();
    await wait(10_000);
    cam.files.unshift(file("IMG_0002.jpg"));
    await wait(3000);
    expect(page.text()).toContain("2 files");
  });

  it("reads the list again only when there is a reason to", async () => {
    const cam = camera();
    await connect();
    const page = await openGallery();
    await wait(10_000);
    const settled = cam.listings();
    await wait(60_000);
    expect(cam.listings()).toBe(settled);

    page.unmount();
    mounted.length = 0;
    vi.mocked(cam.transport.countMedia).mockClear();
    await wait(60_000);
    expect(cam.transport.countMedia).not.toHaveBeenCalled();
  });

  it("keeps the list, the selection and what is known about a file", async () => {
    const cam = camera();
    const { library, loadingLibrary, gallery } = await connect();
    const page = await openGallery();
    await wait(10_000);
    const [known] = library.value;
    Object.assign(known!, { size: 1234, width: 200, height: 100, panoramic: true });
    gallery.select(known!);
    cam.files[0]!.size = 0;
    const loading = vi.fn();
    watch(loadingLibrary, loading, { flush: "sync" });

    cam.files.unshift(file("IMG_0002.jpg"));
    await wait(3000);
    expect(library.value.map((item) => item.name)).toEqual(["IMG_0002.jpg", "IMG_0001.jpg"]);
    expect(library.value[1]).toBe(known);
    expect(known).toMatchObject({ size: 1234, width: 200, height: 100, panoramic: true });
    expect(gallery.selected.value).toEqual(new Set([known!.id]));
    expect(loading).not.toHaveBeenCalled();
    expect(page.find("[aria-busy=true]").exists()).toBe(false);
  });

  it("does not bring back a file deleted while the list was being read", async () => {
    const cam = camera();
    cam.files.push(file("IMG_0000.jpg"));
    const { library, removeFromLibrary, syncLibrary } = await connect();
    const before = [...cam.files];
    let release = () => {};
    vi.mocked(cam.transport.listMedia).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return before;
    });
    const reading = syncLibrary();
    const [gone] = cam.files.splice(0, 1);
    removeFromLibrary([gone!.cameraPath]);
    release();
    await reading;
    expect(library.value.map((item) => item.name)).toEqual(["IMG_0000.jpg"]);
  });

  it("keeps the list and shows no error when the camera does not answer", async () => {
    const cam = camera();
    const { error, library, isConnected } = await connect();
    const page = await openGallery();
    cam.offline = true;
    await wait(10_000);
    expect(error.value).toBeNull();
    expect(library.value).toHaveLength(1);
    expect(page.text()).toContain("1 file");
    expect(isConnected.value).toBe(true);
  });

  it("asks nothing while no camera is connected", async () => {
    const cam = camera();
    await openGallery();
    await wait(10_000);
    expect(cam.transport.countMedia).not.toHaveBeenCalled();
    expect(cam.transport.listMedia).not.toHaveBeenCalled();
  });
});
