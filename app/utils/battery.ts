/** Level, OKLCH hue, and lightness and chroma on a dark and on a light background. */
const STOPS = [
  { level: 5, hue: 25, dark: [0.68, 0.2], light: [0.54, 0.2] },
  { level: 30, hue: 58, dark: [0.78, 0.16], light: [0.55, 0.13] },
  { level: 60, hue: 148, dark: [0.8, 0.17], light: [0.53, 0.14] },
] as const;

/** Red when nearly empty, through orange around 30, to green from 60, with no steps. */
export function batteryColor(level: number): { dark: string; light: string } {
  const [empty, middle, full] = STOPS;
  const [from, to] = level < middle.level ? [empty, middle] : [middle, full];
  const part = Math.min(1, Math.max(0, (level - from.level) / (to.level - from.level)));
  const mix = (a: number, b: number) => Number((a + (b - a) * part).toFixed(3));
  const color = (on: "dark" | "light") =>
    `oklch(${mix(from[on][0], to[on][0])} ${mix(from[on][1], to[on][1])} ${mix(from.hue, to.hue)})`;
  return { dark: color("dark"), light: color("light") };
}
