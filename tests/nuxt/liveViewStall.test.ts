import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import LiveView from "~/components/LiveView.vue";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

let view: Awaited<ReturnType<typeof mountSuspended>> | undefined;

async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function setup(osc: string | null = null) {
  setCameraTransport(makeFakeTransport({ probeOscPreview: async () => osc }));
  const { camera, live } = await mountComposable(() => ({
    camera: useCamera(),
    live: useLiveView(),
  }));
  await camera.connect();
  view = await mountSuspended(LiveView);
  return { live, view };
}

const body = (start: (controller: ReadableStreamDefaultController<Uint8Array>) => void) =>
  vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start })));

afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.unstubAllGlobals();
  resetCameraTransport();
  clearNuxtState(undefined, { reset: true });
});

describe("LiveView when the picture ends", () => {
  it("stalls at the end of the stream", async () => {
    const { live } = await setup();
    vi.stubGlobal(
      "fetch",
      body((controller) => controller.close()),
    );
    await live.start();
    await settle();
    expect(live.stalled.value).toBe(true);
    expect(live.error.value).toBe("The preview stopped.");
  });

  it("stalls when the stream breaks", async () => {
    const { live } = await setup();
    vi.stubGlobal(
      "fetch",
      body((controller) => controller.error(new Error("reset"))),
    );
    await live.start();
    await settle();
    expect(live.stalled.value).toBe(true);
  });

  it("does not call a stop a stall", async () => {
    const { live } = await setup();
    vi.stubGlobal(
      "fetch",
      body(() => {}),
    );
    await live.start();
    await settle();
    await live.stop();
    await settle();
    expect(live.stalled.value).toBe(false);
    expect(live.error.value).toBeNull();
  });

  it("stalls when the picture cannot be loaded", async () => {
    const { live, view } = await setup("http://127.0.0.1:9000/osc");
    await live.start();
    await settle();
    await view.get("img").trigger("error");
    expect(live.stalled.value).toBe(true);
  });
});
