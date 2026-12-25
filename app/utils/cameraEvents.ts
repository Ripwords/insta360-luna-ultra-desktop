import { decodeRaw } from "~/utils/protobuf";
import { decodeMessage, enumLabel, MSG, type ProtoObject } from "~/utils/lunaProto";

/** Something the camera sent without being asked, as the Rust side forwards it. */
export type CameraEvent =
  | { kind: "notification"; code: number; body: number[] }
  /** One Deep Track sample, sent with every preview frame while it runs. */
  | { kind: "track"; body: number[] };

/** Notification numbers, from captures of the official app and the vendor's protos. */
export const NOTIFICATION = {
  BATTERY_UPDATE: 8195,
  BATTERY_LOW: 8196,
  STORAGE_UPDATE: 8198,
  STORAGE_FULL: 8199,
  TEMPERATURE: 8214,
  REMAINING: 8225,
  CAPTURE_MODE_CHANGED: 8275,
  TRACKING_STATE: 8315,
  LENS_INFO_UPDATE: 8333,
  PHOTOGRAPHY_OPTIONS_CHANGED: 8334,
  LENS_CHANGED: 8341,
} as const;

export type CameraNotification =
  | { type: "battery"; status: ProtoObject }
  | { type: "card"; state: string }
  /** 0 is normal and 4 is shutting down. */
  | { type: "temperature"; level: number }
  | { type: "remaining"; seconds: number }
  | { type: "options"; options: ProtoObject; functionMode: string }
  | { type: "mode" }
  /**
   * A lens accessory went on or came off. Nobody has recorded what the body
   * holds, so this only says to read the lens option again.
   */
  | { type: "lens" };

const varint = (body: Uint8Array, field: number): number => {
  const found = decodeRaw(body).find((entry) => entry.field === field);
  return typeof found?.value === "number" ? found.value : 0;
};

const nested = (body: Uint8Array, field: number): Uint8Array | null => {
  const found = decodeRaw(body).find((entry) => entry.field === field);
  return found?.value instanceof Uint8Array ? found.value : null;
};

/** Null for anything we do not know, or that arrives without its payload. */
export function decodeCameraNotification(
  code: number,
  body: Uint8Array,
): CameraNotification | null {
  switch (code) {
    case NOTIFICATION.BATTERY_UPDATE:
    case NOTIFICATION.BATTERY_LOW: {
      const status = nested(body, 1);
      return status ? { type: "battery", status: decodeMessage(MSG.BatteryStatus, status) } : null;
    }
    case NOTIFICATION.STORAGE_UPDATE:
      return { type: "card", state: String(enumLabel(CARD_STATE, varint(body, 1))) };
    case NOTIFICATION.STORAGE_FULL:
      return { type: "card", state: "STOR_CS_NOSPACE" };
    case NOTIFICATION.TEMPERATURE:
      return { type: "temperature", level: varint(body, 1) };
    case NOTIFICATION.REMAINING:
      return { type: "remaining", seconds: varint(body, 1) };
    case NOTIFICATION.PHOTOGRAPHY_OPTIONS_CHANGED: {
      const options = nested(body, 2);
      if (!options) return null;
      return {
        type: "options",
        options: decodeMessage(MSG.PhotographyOptions, options),
        functionMode: String(enumLabel(FUNCTION_MODE, varint(body, 3))),
      };
    }
    case NOTIFICATION.CAPTURE_MODE_CHANGED:
      return { type: "mode" };
    case NOTIFICATION.LENS_INFO_UPDATE:
    case NOTIFICATION.LENS_CHANGED:
      return { type: "lens" };
    default:
      return null;
  }
}

const CARD_STATE = "insta360.messages.CardState";
const FUNCTION_MODE = "insta360.messages.FunctionMode";
