import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endlessPreview } from "../docs/site/app/mocks/mockPreview";

const CLIP = Uint8Array.from({ length: 240 }, (_, index) => index);

describe("the demo's simulated preview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** The clip as the site hands it over: in 12 pieces, one a second, or all at once. */
  function download(pieceMs = 0): ReadableStream<Uint8Array> {
    let piece = 0;
    return new ReadableStream({
      async pull(controller) {
        if (pieceMs) await new Promise((resolve) => setTimeout(resolve, pieceMs));
        controller.enqueue(CLIP.slice(piece * 20, ++piece * 20));
        if (piece === 12) controller.close();
      },
    });
  }

  async function readFor(ms: number, pieceMs = 1000) {
    const reader = endlessPreview(download(pieceMs), 12).getReader();
    const bytes: number[] = [];
    let ended = false;
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes.push(...value);
      }
      ended = true;
    })();
    await vi.advanceTimersByTimeAsync(ms);
    return { bytes, cancel: () => reader.cancel(), ended: () => ended };
  }

  it("hands over what has arrived without waiting for the whole clip", async () => {
    const { bytes, cancel } = await readFor(1100);
    expect(bytes).toEqual(Array.from(CLIP.slice(0, 20)));
    await cancel();
  });

  it("repeats the clip at the speed it plays", async () => {
    const { bytes, cancel } = await readFor(6000, 0);
    expect(bytes.length - CLIP.length).toBeGreaterThanOrEqual(116);
    expect(bytes.length - CLIP.length).toBeLessThanOrEqual(124);
    await cancel();
  });

  it("starts the clip again at its end, and never ends by itself", async () => {
    const { bytes, cancel, ended } = await readFor(30_000);
    expect(ended()).toBe(false);
    expect(bytes.slice(0, 240)).toEqual([...CLIP]);
    expect(bytes.slice(240, 480)).toEqual([...CLIP]);
    await cancel();
  });

  it("leaves no timer behind once nobody is reading", async () => {
    const { cancel } = await readFor(1000);
    await cancel();
    await vi.advanceTimersByTimeAsync(1500);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("breaks off when live view gives up on it", async () => {
    const abort = new AbortController();
    const reader = endlessPreview(download(1000), 12, abort.signal).getReader();
    const reading = reader.read();
    abort.abort();
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
