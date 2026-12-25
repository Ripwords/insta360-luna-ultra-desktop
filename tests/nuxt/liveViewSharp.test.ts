import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSuspended } from "@nuxt/test-utils/runtime";
import LiveView from "~/components/LiveView.vue";
import type { AnnexBDecoderEvents } from "~/utils/annexBDecoder";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const decoder = vi.hoisted(() => ({ events: null as AnnexBDecoderEvents | null }));
vi.mock("~/utils/annexBDecoder", () => ({
  AnnexBDecoder: class {
    constructor(events: AnnexBDecoderEvents) {
      decoder.events = events;
    }
    push = () => true;
    reset() {}
  },
}));

/** Says yes to everything, and gives each constant its own name as its value. */
function fakeWebGL(overrides: Record<string, unknown> = {}) {
  const known: Record<string, unknown> = {
    isContextLost: () => false,
    getError: () => "NO_ERROR",
    getExtension: () => null,
    ...overrides,
  };
  return new Proxy(known, {
    get: (target, name: string) =>
      target[name] ?? (/^[A-Z][A-Z0-9_]+$/.test(name) ? name : () => ({})),
  });
}

let view: Awaited<ReturnType<typeof mountSuspended>> | undefined;
const drawImage = vi.fn();
let webgl: ReturnType<typeof fakeWebGL> | null;

beforeEach(() => {
  drawImage.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
    kind === "webgl2"
      ? webgl
      : {
          drawImage,
          getImageData: () => ({ data: new Uint8ClampedArray(4) }),
        }) as unknown as HTMLCanvasElement["getContext"]);
});

afterEach(() => {
  view?.unmount();
  view = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetCameraTransport();
  clearNuxtState(undefined, { reset: true });
});

async function setup() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new ReadableStream<Uint8Array>())),
  );
  setCameraTransport(makeFakeTransport({ probeOscPreview: async () => null }));
  const { camera, live, frameSize } = await mountComposable(() => ({
    camera: useCamera(),
    live: useLiveView(),
    frameSize: useFrameSize(),
  }));
  await camera.connect();
  const mounted = await mountSuspended(LiveView);
  view = mounted;
  await live.start();
  const [sharp, flat] = mounted.findAll("canvas").map((canvas) => canvas.element);

  /** Which canvas shows the picture once this frame is painted. */
  async function paint() {
    const close = vi.fn();
    const frame = { displayWidth: 1280, displayHeight: 720, close };
    decoder.events?.frame(frame as unknown as VideoFrame);
    expect(close).toHaveBeenCalledOnce();
    await nextTick();
    const shown = [sharp, flat].filter((canvas) => canvas?.style.display !== "none");
    expect(shown).toHaveLength(1);
    return shown[0] === sharp ? "sharp" : "flat";
  }
  return { paint, sharp, frameSize };
}

describe("LiveView's sharper picture", () => {
  it("shows the plain picture without WebGL2", async () => {
    webgl = null;
    const { paint, frameSize } = await setup();
    expect(await paint()).toBe("flat");
    expect(drawImage).toHaveBeenCalledOnce();
    expect(frameSize.value).toEqual({ width: 1280, height: 720 });
  });

  it("shows the plain picture when a video frame can't be uploaded", async () => {
    webgl = fakeWebGL({
      texImage2D: () => {
        throw new TypeError("not a TexImageSource");
      },
    });
    const { paint } = await setup();
    expect(await paint()).toBe("flat");
    expect(await paint()).toBe("flat");
  });

  it("shows the plain picture while the graphics context is lost", async () => {
    webgl = fakeWebGL();
    const { paint, sharp, frameSize } = await setup();
    expect(await paint()).toBe("sharp");
    expect(frameSize.value).toEqual({ width: 1280, height: 720 });

    const lost = new Event("webglcontextlost", { cancelable: true });
    sharp?.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    expect(await paint()).toBe("flat");

    sharp?.dispatchEvent(new Event("webglcontextrestored"));
    expect(await paint()).toBe("sharp");
  });
});
