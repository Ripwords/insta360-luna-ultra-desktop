import type { ProtoObject } from "~/utils/lunaProto";

export interface CameraHealth {
  /** From 0, normal, to 4, shutting down. */
  temperature: number;
  card: string | null;
  /** Percent, or null when the camera has not said. */
  battery: number | null;
  charging: boolean;
}

export interface CameraAlert {
  text: string;
  /** Costs the user the shot if they miss it. */
  urgent: boolean;
}

const HOT = 2;
const SHUTTING_DOWN = 4;
export const LOW_BATTERY = 10;

/**
 * None of these stops a recording from here: the camera also has built-in
 * storage and does not say which one it will save to. For the same reason a
 * missing card is not a problem and is not listed.
 */
const CARD_PROBLEMS: Record<string, string> = {
  STOR_CS_NOSPACE: "Storage is full",
  STOR_CS_INVALID_FORMAT: "The card needs formatting",
  STOR_CS_WPCARD: "The card is write-protected",
};
/** These may pass, or not matter. */
const CARD_WARNINGS: Record<string, string> = {
  STOR_CS_OTHER_ERROR: "Storage error",
  STOR_CS_NOT_MOUNTED: "The card is not ready",
};

const TOO_HOT = "Too hot, the camera is shutting down";

/** What the user has to know about the camera itself, the worst first. */
export function cameraAlerts({
  temperature,
  card,
  battery,
  charging,
}: CameraHealth): CameraAlert[] {
  const alerts: CameraAlert[] = [];
  const add = (urgent: boolean, text: string | undefined) => {
    if (text) alerts.push({ text, urgent });
  };
  if (temperature >= SHUTTING_DOWN) add(true, TOO_HOT);
  add(true, CARD_PROBLEMS[card ?? ""]);
  if (battery !== null && battery <= LOW_BATTERY && !charging) add(true, `Battery at ${battery}%`);
  if (temperature >= HOT && temperature < SHUTTING_DOWN) add(false, "The camera is getting hot");
  add(false, CARD_WARNINGS[card ?? ""]);
  return alerts;
}

/** Why a new recording or photo is certain to fail, or null. */
export function startBlock({ temperature }: Pick<CameraHealth, "temperature">): string | null {
  return temperature >= SHUTTING_DOWN ? TOO_HOT : null;
}

const number = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** The camera leaves zeros out, so a report without a level means an empty battery. */
export function readBattery(
  status: ProtoObject | undefined,
): { level: number; charging: boolean } | null {
  if (!status || Object.keys(status).length === 0) return null;
  return { level: number(status.battery_level) ?? 0, charging: status.power_type === "ADAPTER" };
}

/** Bytes. A bare card state says nothing about space, so that is not zero. */
export function readStorage(
  state: ProtoObject | undefined,
): { free: number; total: number | null } | null {
  const total = number(state?.total_space);
  const free = number(state?.free_space) ?? (total ? 0 : null);
  return free === null ? null : { free, total };
}
