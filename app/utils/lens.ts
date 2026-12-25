/**
 * What is screwed on in front of the lens. The camera reports it as device
 * option 169. The list is the vendor's own; which entry each Luna accessory
 * reports has not been recorded, so the lens menu also takes a manual choice.
 */
export interface LensInfo {
  label: string;
  /** What the accessory multiplies the zoom by. */
  scale: number;
}

/** The Luna's telephoto converter multiplies the focal length by 1.5. */
export const TELE_SCALE = 1.5;

const plain = (label: string): LensInfo => ({ label, scale: 1 });

const LENSES: Record<string, LensInfo> = {
  LENS_UNKNOWN: plain("Not reported"),
  LENS_STANDARD: plain("Standard lens"),
  LENS_BLACK_MIST: plain("Black mist filter"),
  LENS_WIDE_ANGLE: plain("Wide-angle lens"),
  LENS_ADJUSTABLE_MACRO: plain("Adjustable macro lens"),
  LENS_ANAMORPHIC: plain("Anamorphic lens"),
  LENS_STAR_FILTER: plain("Star filter"),
  LENS_ND_FILTER: plain("ND filter"),
  LENS_MACRO: plain("Macro lens"),
  LENS_MACRO_5: plain("Macro lens 5"),
  LENS_MACRO_11P6: plain("Macro lens 11.6"),
  LENS_MACRO_21P5: plain("Macro lens 21.5"),
  LENS_MACRO_38: plain("Macro lens 38"),
  LENS_TELEPHOTO_50MM: { label: "Telephoto lens 50 mm", scale: TELE_SCALE },
  LENS_WIDE_ANGLE_180: plain("Wide-angle lens 180°"),
  LENS_TELEPHOTO_85MM: { label: "Telephoto lens 85 mm", scale: TELE_SCALE },
  LENS_ND16: plain("ND16 filter"),
  LENS_ND32: plain("ND32 filter"),
  LENS_ND64: plain("ND64 filter"),
};

/** Null when the camera names an accessory this list does not have. */
export const lensInfo = (type: string | null): LensInfo | null =>
  type === null ? null : (LENSES[type] ?? null);

/** Follow the camera, or say what is fitted when it gets that wrong. */
export type LensChoice = "auto" | "none" | "tele";

export function lensScale(choice: LensChoice, detected: string | null): number {
  if (choice === "tele") return TELE_SCALE;
  if (choice === "none") return 1;
  return lensInfo(detected)?.scale ?? 1;
}

/** What the zoom numbers go by, and who said so. */
export function lensSummary(choice: LensChoice, detected: string | null): string {
  if (choice === "tele") return "Telephoto converter, chosen by hand";
  if (choice === "none") return "No converter, chosen by hand";
  const reported = detected === "LENS_UNKNOWN" ? null : lensInfo(detected);
  return reported ? `${reported.label}, detected by the camera` : "None detected by the camera";
}
