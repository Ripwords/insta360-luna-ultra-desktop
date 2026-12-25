import { expect, it } from "vitest";
import { batteryColor } from "~/utils/battery";

it("goes from red through orange to green without a step", () => {
  const hue = (level: number) => Number(/ ([\d.]+)\)$/.exec(batteryColor(level).dark)![1]);
  expect([0, 30, 60, 100].map(hue)).toEqual([25, 58, 148, 148]);
  for (let level = 1; level <= 100; level++) {
    const step = hue(level) - hue(level - 1);
    expect(step).toBeGreaterThanOrEqual(0);
    expect(step).toBeLessThan(4);
  }
});
