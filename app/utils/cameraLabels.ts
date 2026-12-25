/**
 * Human labels for the camera's exposure enums.
 *
 * The ShutterSpeed enum encodes its values in the name: `D` is a division bar
 * and `P` a decimal point, so `SPEED_1D8000` is 1/8000 and `SPEED_1P6` is
 * 1.6 seconds. Decoding that yields exactly the wheel the phone app shows.
 */

import { CONTROL_SECTIONS } from "~/utils/cameraControls";
import { enumNames } from "~/utils/lunaProto";
import type { WriteOutcome } from "~/composables/useCameraSettings";

export const SHUTTER_SPEED_ENUM = "insta360.messages.PhotographyOptions.ShutterSpeed";

export interface WheelStep {
  value: string;
  label: string;
}

const NUMERIC = /^\d+(?:P\d+)?P?$/;

/** `1P6` -> `1.6`, `12P5` -> `12.5`, `8P` -> `8`. */
const decimal = (part: string): string => part.replace(/P(\d+)/, ".$1").replace(/P$/, "");

export function shutterLabel(name: string): string {
  if (name === "SPEED_AUTO") return "Auto";
  if (!name.startsWith("SPEED_")) return name;

  const body = name.slice("SPEED_".length);
  const [numerator, denominator, ...rest] = body.split("D");
  if (rest.length > 0 || !numerator || !NUMERIC.test(numerator)) return name;

  if (denominator === undefined) return `${decimal(numerator)} s`;
  if (!NUMERIC.test(denominator)) return name;
  return `${decimal(numerator)}/${decimal(denominator)}`;
}

export const shutterSteps = (): WheelStep[] =>
  enumNames(SHUTTER_SPEED_ENUM).map((value) => ({ value, label: shutterLabel(value) }));

/**
 * A ShutterSpeed enum name as exposure time in seconds — the raw double the
 * camera's video_exposure/still_exposure fields expect. `SPEED_1D120` is 1/120,
 * `SPEED_1P3` is 1.3s. Auto (or anything unparseable) is 0.
 */
export function shutterSeconds(name: string): number {
  if (!name.startsWith("SPEED_") || name === "SPEED_AUTO") return 0;
  const toNum = (part: string): number => Number(part.replace(/P(\d+)/, ".$1").replace(/P$/, ""));
  const [numerator, denominator] = name.slice("SPEED_".length).split("D");
  const n = toNum(numerator ?? "");
  if (!Number.isFinite(n)) return 0;
  if (denominator === undefined) return n;
  const d = toNum(denominator);
  return d ? n / d : 0;
}

/**
 * Names the camera's own UI uses, where the raw enum value would not match it.
 * "COLOR_MODE_NORMAL" is "Standard" on the camera, "COLOR_MODE_LOG" is "i-Log",
 * and so on. Anything not listed falls back to a tidied form of its enum name.
 */
const FRIENDLY_LABELS: Record<string, string> = {
  // color_mode — the camera's "Color Mode" picker (Standard / i-Log / Dolby Vision)
  COLOR_MODE_NORMAL: "Standard",
  COLOR_MODE_LOG: "i-Log",
  COLOR_MODE_HDR: "Dolby Vision",
  // white balance presets
  WB_AUTO: "Auto",
  WB_2700K: "2700 K",
  WB_4000K: "4000 K",
  WB_5000K: "5000 K",
  WB_6500K: "6500 K",
  WB_7500K: "7500 K",
  // gamma_mode — the camera's "Filter" picker: three Leica colour profiles and
  // six cinematic looks, named as the camera names them
  FILTER_NONE: "Original",
  FILTER_LEICA_NATURAL: "Leica Natural",
  FILTER_LEICA_VIVID: "Leica Vivid",
  FILTER_LEICA_CHROME: "Leica Chrome",
  FILTER_POS_FILM: "Pos Film",
  FILTER_NEG_FILM: "Neg Film",
  FILTER_CC_FILM: "CC Film",
  FILTER_NC_FILM: "NC Film",
  FILTER_FRESH: "Fresh",
  FILTER_CINEMATIC: "Cinematic",
  // filter intensity, which only the six cinematic filters offer
  INTENSITY_LOW: "Low",
  INTENSITY_MEDIUM: "Medium",
  INTENSITY_HIGH: "High",
  // pano_aspect — Pano's 360 / 2:1 choice
  PANO_ASPECT_360: "360",
  PANO_ASPECT_2_1: "2:1",
};

/** Label an enum value the way the camera does, or tidy its name if unlisted. */
export const optionLabel = (value: string): string =>
  FRIENDLY_LABELS[value] ?? value.replace(/_/g, " ");

/**
 * Enum values the Luna Ultra does not actually offer, hidden from the pickers.
 *
 * Empty, and worth keeping that way. This list used to paper over two enums the
 * extraction got wrong — COLOR_MODE's phantom "Vivid" and gamma_mode's
 * Urban/Ocean Blue/Snow/… looks. Both are now corrected at the source (see the
 * overrides in scripts/build-schema.mjs), so the enums name only what the camera
 * has and there is nothing left to filter. Hiding a wrong value was always a
 * worse fix than not having the wrong value.
 */
const HIDDEN_OPTIONS = new Set<string>([]);

/** Enum values worth offering in a picker — drops ones this camera doesn't have. */
export const visibleEnumNames = (enumName: string): string[] =>
  enumNames(enumName).filter((value) => !HIDDEN_OPTIONS.has(value));

/** The nearest ShutterSpeed enum name for a raw seconds value, for showing the
 * wheel's current position back (video_exposure stores seconds, the wheel picks
 * enum steps). 0 seconds is Auto. */
export function shutterNameForSeconds(seconds: number): string {
  if (!seconds) return "SPEED_AUTO";
  let best = "SPEED_AUTO";
  let bestDiff = Infinity;
  for (const value of enumNames(SHUTTER_SPEED_ENUM)) {
    if (value === "SPEED_AUTO") continue;
    const diff = Math.abs(shutterSeconds(value) - seconds);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = value;
    }
  }
  return best;
}

/** The camera treats ISO 0 as automatic. */
export const isoLabel = (value: number): string => (value === 0 ? "Auto" : String(value));

/** `5000 K`, and Auto for the zero the camera uses to mean it. */
export const kelvinLabel = (kelvin: number): string => (kelvin === 0 ? "Auto" : `${kelvin} K`);

/** `30 s`, `1 min 30 s`, `10 h`. Every length of time in the app reads like this. */
export function durationLabel(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds * 10) / 10} s`;
  const whole = Math.round(seconds);
  const parts: [number, string][] = [
    [Math.floor(whole / 3600), "h"],
    [Math.floor((whole % 3600) / 60), "min"],
    [whole % 60, "s"],
  ];
  return parts
    .filter(([count]) => count > 0)
    .map(([count, unit]) => `${count} ${unit}`)
    .join(" ");
}

/** Recording time left, to the minute. */
export const formatRemaining = (seconds: number): string =>
  seconds < 60 ? "<1 min" : durationLabel(Math.round(seconds / 60) * 60);

/** Photo sizes in the official app's order. */
export const PHOTO_SIZES: WheelStep[] = [
  { value: "PHOTO_UHD_4_3", label: "4:3 UHD" },
  { value: "PHOTO_4_3", label: "4:3" },
  { value: "PHOTO_3_4", label: "3:4" },
  { value: "PHOTO_16_9", label: "16:9" },
  { value: "PHOTO_9_16", label: "9:16" },
  { value: "PHOTO_1_1", label: "1:1" },
];

/** The second number the camera wants beside each photo size. 16:9 is zero. */
export const PHOTO_SIZE_IDS: Record<string, number> = {
  PHOTO_1_1: 1,
  PHOTO_9_16: 2,
  PHOTO_4_3: 4,
  PHOTO_3_4: 6,
};

const CONTROLS = new Map(
  CONTROL_SECTIONS.flatMap((section) => section.controls).map((control) => [
    control.field,
    control,
  ]),
);

/** Names for the settings the panel does not list itself. */
const FIELD_LABELS: Record<string, string> = {
  video_exposure: "Exposure",
  still_exposure: "Exposure",
  exposure_bias: "Exposure compensation",
  white_balance_value: "White balance",
  zoom_scale: "Zoom",
  pano_aspect: "Pano aspect",
  live_photo: "Live Photo",
  raw_capture_type: "File type",
  timelapse_interval: "Timelapse interval",
  timelapse_duration: "Timelapse duration",
  gimbal_dir_mode: "Gimbal mode",
  gimbal_speed: "Gimbal speed",
};

/** What a setting is called on screen. */
export function fieldLabel(field: string): string {
  const known = FIELD_LABELS[field] ?? CONTROLS.get(field)?.label;
  if (known) return known;
  const words = field.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A value the camera read back, named the way its control names it. */
export function valueLabel(field: string, value: string): string {
  if (field === "white_balance_value") return kelvinLabel(Number(value));
  if (field === "record_resolution") return resolutionLabel(value);
  if (field === "zoom_scale") return zoomLabel(Number(value));
  if (field === "timelapse_interval") return durationLabel(Number(value) / 1000);
  if (field === "timelapse_duration") {
    return Number(value) === 0 ? "No limit" : durationLabel(Number(value));
  }
  const listed =
    PHOTO_SIZES.find((size) => size.value === value) ??
    CONTROLS.get(field)?.steps?.find((step) => String(step.value) === value);
  return listed?.label ?? optionLabel(value);
}

/** What became of a change, in a sentence. `actual` is what the camera read back. */
export function messageFor(field: string, outcome: WriteOutcome, actual?: string): string {
  const label = fieldLabel(field);
  switch (outcome) {
    case "applied":
      return `The camera confirmed ${label}.`;
    case "differs":
      // Structured values have no short form worth reading out
      return actual === undefined || actual.startsWith("{")
        ? `The camera chose a different ${label}.`
        : `The camera kept ${label} at ${valueLabel(field, actual)}.`;
    case "assumed":
      return `The camera did not confirm ${label}.`;
    case "rejected":
      return `The camera did not accept the new ${label}.`;
  }
}

export const ISO_STEPS = [0, 100, 200, 400, 800, 1600, 3200, 6400];

export const isoSteps = (): WheelStep[] =>
  ISO_STEPS.map((value) => ({ value: String(value), label: isoLabel(value) }));

/**
 * The zoom dial, 1x to 15x — firmware 1.1.8 raised the camera's cap from 12x.
 *
 * `zoom_scale` is a double and the camera takes anything in range, so this is a
 * continuous control rather than a set of stops — the dial is dragged.
 *
 * Position maps to zoom logarithmically, the way a lens barrel is marked: going
 * 1x to 2x reframes the shot far more than 14x to 15x does, so the wide end
 * earns more travel. Linear would squeeze everything useful into a sliver at
 * the bottom of the dial.
 */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 15;

/** Before firmware 1.1.8 the camera stopped at 12x. */
const OLD_ZOOM_MAX = 12;
const FULL_ZOOM_FIRMWARE = [1, 1, 8];

/** The longest zoom this firmware takes. An unread version gets the full range. */
export function zoomMaxFor(firmware: string | undefined): number {
  const version = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(firmware ?? "");
  if (!version) return ZOOM_MAX;
  const parts = version.slice(1).map((part) => Number(part ?? 0));
  const differs = FULL_ZOOM_FIRMWARE.findIndex((want, i) => parts[i] !== want);
  if (differs < 0) return ZOOM_MAX;
  return parts[differs]! > FULL_ZOOM_FIRMWARE[differs]! ? ZOOM_MAX : OLD_ZOOM_MAX;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** Where along the dial (0 at the wide end, 1 at the long end) a zoom sits. */
export const zoomFraction = (scale: number, min = ZOOM_MIN, max = ZOOM_MAX): number =>
  Math.log(clamp(scale, min, max) / min) / Math.log(max / min);

/** The zoom for a position on the dial, rounded to the 0.1 the label shows. */
export function zoomForFraction(fraction: number, min = ZOOM_MIN, max = ZOOM_MAX): number {
  const scale = min * (max / min) ** clamp(fraction, 0, 1);
  return Math.round(clamp(scale, min, max) * 10) / 10;
}

/**
 * `4.9x`, and `2x` rather than `2.0x` — a trailing zero reads as precision the
 * dial does not have, and it makes the label jitter in width as you drag.
 */
export const zoomLabel = (scale: number): string => `${Math.round(scale * 10) / 10}x`;

/** Marked stops on the dial, as the official app has them. The rest are plain ticks. */
export const ZOOM_MARKS = [1, 2, 3, 6, 15];

/**
 * With the telephoto converter on, the official app starts at the 3x lens the
 * converter sits on, and shows what the pair adds up to: 4.5x to 22.5x.
 */
const TELE_ZOOM_MARKS = [3, 6, 9, 12, 15];

export const zoomMinFor = (lensScale: number): number =>
  lensScale > 1 ? TELE_ZOOM_MARKS[0]! : ZOOM_MIN;

/** `zoom` is what the camera is told; `label` is what the picture amounts to. */
export const zoomMarksFor = (
  lensScale: number,
  max = ZOOM_MAX,
): { zoom: number; label: string }[] =>
  [...(lensScale > 1 ? TELE_ZOOM_MARKS : ZOOM_MARKS).filter((zoom) => zoom < max), max].map(
    (zoom) => ({ zoom, label: String(Math.round(zoom * lensScale * 10) / 10) }),
  );

/**
 * Resolutions, split into the three things you actually choose between.
 *
 * A single list of every combination is 37 entries long and useless to pick
 * from — you end up scrolling past 8K to reach 1080p60. But 37 combinations are
 * really a handful of frame sizes times a handful of aspects times a handful of
 * framerates, so the honest control is three short lists, not one long one.
 *
 * Frame size and aspect both live in the dimensions, which is why they are
 * derived here rather than stored: 3840x2160 is 4K at 16:9, and 3840x1632 is
 * the same 4K sensor read at 2.35:1.
 */
export interface ResolutionParts {
  size: string;
  aspect: string;
  fps: number;
}

/** Every frame size this camera has been seen to use, keyed by dimensions. */
const FRAME_SIZES: Record<string, { size: string; aspect: string }> = {
  "7680x4320": { size: "8K", aspect: "16:9" },
  "7680x3268": { size: "8K", aspect: "2.35:1" },
  "3840x2160": { size: "4K", aspect: "16:9" },
  "2160x3840": { size: "4K", aspect: "9:16" },
  "3840x1632": { size: "4K", aspect: "2.35:1" },
  "3072x3072": { size: "3K", aspect: "1:1" },
  "1728x3072": { size: "3K", aspect: "9:16" },
  "2688x1520": { size: "2.7K", aspect: "16:9" },
  "1520x2688": { size: "2.7K", aspect: "9:16" },
  "1920x1080": { size: "1080p", aspect: "16:9" },
  "1080x1920": { size: "1080p", aspect: "9:16" },
};

/** `RES_3840_1632P50` -> 4K, 2.35:1, 50. Null when the name is unreadable. */
export function resolutionParts(name: string): ResolutionParts | null {
  const match = /^RES_(\d+)_(\d+)P(\d+)$/.exec(name);
  if (!match) return null;
  const frame = FRAME_SIZES[`${match[1]}x${match[2]}`];
  if (!frame) return null;
  return { ...frame, fps: Number(match[3]) };
}

/** The reverse, for turning three picker choices back into a value to write. */
export function composeResolution(size: string, aspect: string, fps: number): string | null {
  const dimensions = Object.entries(FRAME_SIZES).find(
    ([, frame]) => frame.size === size && frame.aspect === aspect,
  )?.[0];
  if (!dimensions) return null;
  return `RES_${dimensions.replace("x", "_")}P${fps}`;
}

/** `4K 2.35:1 50`, or the raw name if it cannot be read. */
export function resolutionLabel(name: string): string {
  const parts = resolutionParts(name);
  if (!parts) {
    const match = /^RES_(\d+)_(\d+)P(\d+)$/.exec(name);
    return match ? `${match[1]}×${match[2]} ${match[3]}` : name;
  }
  return parts.aspect === "16:9"
    ? `${parts.size} ${parts.fps}`
    : `${parts.size} ${parts.aspect} ${parts.fps}`;
}
