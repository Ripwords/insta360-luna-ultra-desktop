import { describe, expect, it } from "vitest";
import { decodeRaw } from "~/utils/protobuf";
import {
  boxFromDrag,
  decodeTrackSample,
  encodeComposition,
  encodeTrackBox,
  FRAMING_GRID,
} from "~/utils/tracking";

const float = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true);

const f32 = (field: number, value: number): number[] => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setFloat32(0, value, true);
  return [field * 8 + 5, ...bytes];
};

describe("encodeTrackBox", () => {
  it("sends the time as a varint and the box as four floats from the top-left corner", () => {
    const fields = decodeRaw(encodeTrackBox({ x: 0.25, y: 0.5, w: 0.125, h: 0.375 }, 1000));
    expect(fields.map((f) => [f.field, f.wire])).toEqual([
      [1, 0],
      [2, 5],
      [3, 5],
      [4, 5],
      [5, 5],
    ]);
    expect(fields[0]!.value).toBe(1000);
    expect(fields.slice(1).map((f) => float(f.value as Uint8Array))).toEqual([
      0.25, 0.5, 0.125, 0.375,
    ]);
  });
});

describe("encodeComposition", () => {
  it("places the subject on a grid point with the fixed marker size", () => {
    const fields = decodeRaw(encodeComposition({ x: 0.47, y: 0.447 }, 5));
    const values = fields.slice(1).map((f) => float(f.value as Uint8Array));
    [0.47, 0.447, 0.0591, 0.1051].forEach((want, i) => expect(values[i]).toBeCloseTo(want, 5));
  });

  it("offers nine points", () => {
    expect(FRAMING_GRID).toHaveLength(9);
    expect(new Set(FRAMING_GRID.map((p) => p.label)).size).toBe(9);
  });
});

describe("decodeTrackSample", () => {
  const rect = [...f32(1, 0.25), ...f32(2, 0.5), ...f32(3, 0.125), ...f32(4, 0.25)];
  const sample = (state: number) =>
    new Uint8Array([8, 100, 16, state, 24, 0, 34, rect.length, ...rect]);

  it("reads a tracked subject", () => {
    expect(decodeTrackSample(sample(2))).toEqual({
      state: "tracking",
      box: { x: 0.25, y: 0.5, w: 0.125, h: 0.25 },
    });
  });

  it("keeps the frozen box while the subject is lost", () => {
    expect(decodeTrackSample(sample(3))).toMatchObject({ state: "lost", box: { x: 0.25 } });
  });

  it("treats every other state as idle, with no box", () => {
    for (const state of [0, 1, 4, 5]) {
      expect(decodeTrackSample(sample(state))).toEqual({ state: "idle", box: null });
    }
  });

  it("reads zero coordinates that the camera left out", () => {
    const partial = [...f32(3, 0.5), ...f32(4, 0.5)];
    const body = new Uint8Array([16, 2, 34, partial.length, ...partial]);
    expect(decodeTrackSample(body).box).toEqual({ x: 0, y: 0, w: 0.5, h: 0.5 });
  });

  it("survives a truncated or empty body", () => {
    expect(decodeTrackSample(new Uint8Array(0))).toEqual({ state: "idle", box: null });
    expect(decodeTrackSample(sample(2).subarray(0, 9)).box).toBeNull();
  });
});

describe("boxFromDrag", () => {
  it("works in any drag direction", () => {
    const want = { x: 0.25, y: 0.25, w: 0.5, h: 0.25 };
    expect(boxFromDrag({ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.5 })).toEqual(want);
    expect(boxFromDrag({ x: 0.75, y: 0.5 }, { x: 0.25, y: 0.25 })).toEqual(want);
  });

  it("is cut off at the edge of the frame", () => {
    expect(boxFromDrag({ x: 0.5, y: 0.5 }, { x: 1.5, y: -1 })).toEqual({
      x: 0.5,
      y: 0,
      w: 0.5,
      h: 0.5,
    });
  });

  it("refuses a box too small to hold a subject", () => {
    expect(boxFromDrag({ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.9 })).toBeNull();
  });
});
