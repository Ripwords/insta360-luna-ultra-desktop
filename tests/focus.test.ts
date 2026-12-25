import { describe, expect, it } from "vitest";
import { focusBox } from "~/utils/focus";

const VIDEO = { width: 1920, height: 1080 };

describe("focusBox", () => {
  it("matches the box size the official app sends for 16:9 video and 4:3 photo", () => {
    const video = focusBox({ x: 0.5, y: 0.5 }, VIDEO);
    expect(video.w).toBeCloseTo(0.0869, 3);
    expect(video.h).toBeCloseTo(0.1545, 3);
    const photo = focusBox({ x: 0.5, y: 0.5 }, { width: 4, height: 3 });
    expect(photo.w).toBeCloseTo(0.1159, 3);
  });

  it("is centred on the tap", () => {
    const box = focusBox({ x: 0.4, y: 0.6 }, VIDEO);
    expect(box.x + box.w / 2).toBeCloseTo(0.4);
    expect(box.y + box.h / 2).toBeCloseTo(0.6);
  });

  it("stays inside the frame near a corner", () => {
    expect(focusBox({ x: 0, y: 0 }, VIDEO)).toMatchObject({ x: 0, y: 0 });
    const corner = focusBox({ x: 1, y: 1 }, VIDEO);
    expect(corner.x + corner.w).toBeCloseTo(1);
    expect(corner.y + corner.h).toBeCloseTo(1);
  });
});
