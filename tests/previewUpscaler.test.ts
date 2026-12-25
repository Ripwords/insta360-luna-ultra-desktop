import { describe, expect, it } from "vitest";
import { outputSize } from "~/utils/previewUpscaler";

const HD = { width: 1280, height: 720 };

describe("outputSize", () => {
  it("covers the picture's own pixels on screen", () => {
    expect(outputSize(HD, { width: 1280, height: 720 }, 2)).toEqual({ width: 2560, height: 1440 });
    // Letterboxed: the bars are not drawn
    expect(outputSize(HD, { width: 1200, height: 900 }, 2)).toEqual({ width: 2400, height: 1350 });
  });

  it("leaves whole pixels on both sides of the picture", () => {
    const box = { width: 1001, height: 803 };
    const { width, height } = outputSize(HD, box, 2);
    expect((box.width * 2 - width) % 2).toBe(0);
    expect((box.height * 2 - height) % 2).toBe(0);
  });

  it("keeps the frame's size when the picture is not enlarged", () => {
    expect(outputSize(HD, { width: 1000, height: 800 }, 1)).toEqual(HD);
    expect(outputSize(HD, HD, 1)).toEqual(HD);
    expect(outputSize(HD, { width: 0, height: 0 }, 2)).toEqual(HD);
  });

  it("stops at 4K, in the frame's shape", () => {
    expect(outputSize(HD, { width: 2560, height: 1440 }, 2)).toEqual({ width: 3840, height: 2160 });
    const tall = outputSize({ width: 720, height: 1280 }, { width: 4000, height: 4000 }, 2);
    expect(tall).toEqual({ width: 2160, height: 3840 });
  });
});
