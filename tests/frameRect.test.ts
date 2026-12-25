import { describe, expect, it } from "vitest";
import { containRect, toFrame } from "~/utils/frameRect";

describe("containRect", () => {
  it("letterboxes a wide frame in a square stage", () => {
    expect(containRect({ width: 160, height: 160 }, { width: 1920, height: 1080 })).toEqual({
      left: 0,
      top: 35,
      width: 160,
      height: 90,
    });
  });

  it("pillarboxes a tall frame", () => {
    expect(containRect({ width: 160, height: 160 }, { width: 1080, height: 1920 })).toEqual({
      left: 35,
      top: 0,
      width: 90,
      height: 160,
    });
  });

  it("has no picture before the first frame or while the stage is collapsed", () => {
    expect(containRect({ width: 100, height: 100 }, null)).toBeNull();
    expect(containRect({ width: 0, height: 100 }, { width: 16, height: 9 })).toBeNull();
  });
});

describe("toFrame", () => {
  const rect = { left: 0, top: 35, width: 160, height: 90 };

  it("maps the picture's corners to 0 and 1", () => {
    expect(toFrame({ x: 0, y: 35 }, rect)).toEqual({ x: 0, y: 0 });
    expect(toFrame({ x: 160, y: 125 }, rect)).toEqual({ x: 1, y: 1 });
  });

  it("returns values outside 0..1 on the black bars", () => {
    expect(toFrame({ x: 80, y: 0 }, rect).y).toBeLessThan(0);
  });
});
