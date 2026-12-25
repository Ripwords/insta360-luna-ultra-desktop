import { describe, expect, it } from "vitest";
import { GUIDES, guideShape, isGuide, spiralTransform } from "~/utils/guides";

const numbers = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("guideShape", () => {
  it("draws nothing when off", () => {
    expect(guideShape("off")).toEqual({ lines: "", curve: "" });
  });

  it("splits the picture into thirds", () => {
    expect(guideShape("thirds").lines).toBe(
      "M333.33 0V1000M0 333.33H1000M666.67 0V1000M0 666.67H1000",
    );
  });

  it("puts the golden ratio lines closer to the middle than thirds", () => {
    expect(guideShape("golden").lines).toBe(
      "M381.97 0V1000M0 381.97H1000M618.03 0V1000M0 618.03H1000",
    );
  });

  it("runs the spiral from a corner in to where the squares close", () => {
    const { curve, lines } = guideShape("spiral");
    expect(curve.startsWith("M0 1000A618.03 1000 0 0 1 618.03 0")).toBe(true);
    // Each full turn keeps (1 - g)² of each side, starting g in from the edge,
    // so both coordinates close on g / (1 - (1 - g)²), which is 0.7236
    const g = (Math.sqrt(5) - 1) / 2;
    const eye = (1000 * g) / (1 - (1 - g) ** 2);
    const [x, y] = numbers(curve).slice(-2);
    expect(Math.abs(x! - eye)).toBeLessThan(20);
    expect(Math.abs(y! - eye)).toBeLessThan(20);
    expect(lines).toContain("M618.03 0V1000");
  });

  it("keeps every guide inside the picture", () => {
    for (const { value } of GUIDES) {
      const { lines, curve } = guideShape(value);
      for (const n of numbers(lines + curve)) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(1000);
      }
    }
  });
});

describe("spiralTransform", () => {
  const land = { width: 1920, height: 1080 };
  it("reaches all four corners", () => {
    const all = [0, 1, 2, 3].map((turn) => spiralTransform(turn, land));
    expect(new Set(all).size).toBe(4);
    expect(all[0]).toBe("matrix(1 0 0 1 0 0)");
  });

  it("runs along the long edge of an upright picture", () => {
    expect(spiralTransform(0, { width: 1080, height: 1920 })).toBe("matrix(0 1 1 0 0 0)");
  });
});

it("knows its own names only", () => {
  expect(isGuide("spiral")).toBe(true);
  expect(isGuide("toString")).toBe(false);
  expect(isGuide(null)).toBe(false);
});
