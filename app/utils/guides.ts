import type { Size } from "~/utils/frameRect";

export const GUIDES = [
  { value: "off", label: "None" },
  { value: "thirds", label: "Rule of thirds" },
  { value: "grid", label: "Square grid" },
  { value: "golden", label: "Golden ratio" },
  { value: "spiral", label: "Fibonacci spiral" },
  { value: "diagonals", label: "Diagonals" },
  { value: "centre", label: "Centre cross" },
] as const;

export type Guide = (typeof GUIDES)[number]["value"];

export const isGuide = (value: unknown): value is Guide =>
  GUIDES.some((guide) => guide.value === value);

/** Guides are drawn on a square this wide, then stretched over the picture. */
export const GUIDE_SIZE = 1000;

export interface GuideShape {
  lines: string;
  /** The line to follow, when the others only help to place it. */
  curve: string;
}

const GOLDEN = (Math.sqrt(5) - 1) / 2;
const SPIRAL_TURNS = 9;

const at = (fraction: number) => Number((fraction * GUIDE_SIZE).toFixed(2));

const cross = (...fractions: number[]) =>
  fractions.map((f) => `M${at(f)} 0V${GUIDE_SIZE}M0 ${at(f)}H${GUIDE_SIZE}`).join("");

/**
 * Cuts the largest square off a golden rectangle again and again, going left,
 * top, right, bottom, with a quarter turn through each square. Stretched to a
 * unit square, every cut takes the same share of what is left.
 */
function spiral(): GuideShape {
  let [left, top, right, bottom] = [0, 0, 1, 1];
  let lines = "";
  let curve = `M${at(left)} ${at(bottom)}`;
  for (let i = 0; i < SPIRAL_TURNS; i++) {
    const side = i % 4;
    const width = side % 2 === 0 ? (right - left) * GOLDEN : right - left;
    const height = side % 2 === 0 ? bottom - top : (bottom - top) * GOLDEN;
    let end: [number, number];
    if (side === 0) {
      left += width;
      end = [left, top];
      lines += `M${at(left)} ${at(top)}V${at(bottom)}`;
    } else if (side === 1) {
      top += height;
      end = [right, top];
      lines += `M${at(left)} ${at(top)}H${at(right)}`;
    } else if (side === 2) {
      right -= width;
      end = [right, bottom];
      lines += `M${at(right)} ${at(top)}V${at(bottom)}`;
    } else {
      bottom -= height;
      end = [left, bottom];
      lines += `M${at(left)} ${at(bottom)}H${at(right)}`;
    }
    curve += `A${at(width)} ${at(height)} 0 0 1 ${at(end[0])} ${at(end[1])}`;
  }
  return { lines, curve };
}

const SHAPES: Record<Guide, GuideShape> = {
  off: { lines: "", curve: "" },
  thirds: { lines: cross(1 / 3, 2 / 3), curve: "" },
  grid: { lines: "", curve: "" },
  golden: { lines: cross(1 - GOLDEN, GOLDEN), curve: "" },
  spiral: spiral(),
  diagonals: {
    lines: `M0 0L${GUIDE_SIZE} ${GUIDE_SIZE}M${GUIDE_SIZE} 0L0 ${GUIDE_SIZE}`,
    curve: "",
  },
  centre: { lines: cross(1 / 2), curve: "" },
};

const DEFAULT_FRAME: Size = { width: 16, height: 9 };
/** Squares along the short edge of the picture. */
const GRID_ROWS = 6;

/** Real squares, counted out from the middle so the edges are cut evenly. */
function squareGrid({ width, height }: Size): string {
  const cell = Math.min(width, height) / GRID_ROWS;
  const steps = (length: number) => {
    const found: number[] = [];
    for (let d = 0; d < length / 2 - cell * 0.01; d += cell) {
      found.push(0.5 + d / length);
      if (d > 0) found.unshift(0.5 - d / length);
    }
    return found;
  };
  return (
    steps(width)
      .map((x) => `M${at(x)} 0V${GUIDE_SIZE}`)
      .join("") +
    steps(height)
      .map((y) => `M0 ${at(y)}H${GUIDE_SIZE}`)
      .join("")
  );
}

export const guideShape = (guide: Guide, frame: Size = DEFAULT_FRAME): GuideShape =>
  guide === "grid" ? { lines: squareGrid(frame), curve: "" } : SHAPES[guide];

export const SPIRAL_CORNERS = 4;

/** Points the spiral at another corner, and along the long edge of the picture. */
export function spiralTransform(turn: number, { width, height }: Size): string {
  const flipX = turn === 1 || turn === 2;
  const flipY = turn === 2 || turn === 3;
  const [x, y] = [flipX ? -1 : 1, flipY ? -1 : 1];
  const [dx, dy] = [flipX ? GUIDE_SIZE : 0, flipY ? GUIDE_SIZE : 0];
  return height > width ? `matrix(0 ${y} ${x} 0 ${dx} ${dy})` : `matrix(${x} 0 0 ${y} ${dx} ${dy})`;
}
