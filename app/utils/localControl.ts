import type { EncodedImage } from "~/utils/viewfinderFrame";

/** What the local control server forwards. Mirrors `Action` in local_control.rs. */
export type ControlAction =
  | { kind: "recording"; to: "start" | "stop" | "toggle" }
  | { kind: "tracking"; to: "start" | "stop" | "toggle" }
  | { kind: "takePhoto" }
  | { kind: "setMode"; mode: string }
  | { kind: "setZoom"; zoom: number }
  /** Degrees. Null leaves that axis where it is. */
  | { kind: "pointGimbal"; pan: number | null; tilt: number | null; relative: boolean }
  | { kind: "recenterGimbal" }
  | { kind: "flipGimbal" }
  | { kind: "look" }
  | { kind: "status" };

export interface ControlRequest {
  id: number;
  action: ControlAction;
}

/** Null in a body means unknown, and is left out of the reply. */
export type ControlBody = Record<string, string | number | boolean | null>;

export type ControlAnswer =
  | { kind: "done"; body: ControlBody; image?: EncodedImage }
  | { kind: "refused"; reason: string };

export const done = (body: ControlBody = {}, image?: EncodedImage): ControlAnswer =>
  image ? { kind: "done", body, image } : { kind: "done", body };
export const refused = (reason: string): ControlAnswer => ({ kind: "refused", reason });

export const DEFAULT_CONTROL_PORT = 17823;
export const CONTROL_PORT_MIN = 1024;
export const CONTROL_PORT_MAX = 65535;

export const isControlPort = (port: unknown): port is number =>
  typeof port === "number" &&
  Number.isInteger(port) &&
  port >= CONTROL_PORT_MIN &&
  port <= CONTROL_PORT_MAX;

export interface ControlSettings {
  enabled: boolean;
  port: number;
}

export function parseControlSettings(stored: string | null): ControlSettings {
  const off = { enabled: false, port: DEFAULT_CONTROL_PORT };
  try {
    const value: unknown = JSON.parse(stored ?? "null");
    if (typeof value !== "object" || value === null) return off;
    return {
      enabled: "enabled" in value && value.enabled === true,
      port: "port" in value && isControlPort(value.port) ? value.port : off.port,
    };
  } catch {
    return off;
  }
}

/** Where an app that speaks the Model Context Protocol connects. */
export const mcpAddress = (port: number): string => `http://127.0.0.1:${port}/mcp`;

/** The configuration most MCP apps read, ready to paste. */
export const mcpConfig = (port: number): string =>
  JSON.stringify(
    { mcpServers: { "luna-ultra": { type: "http", url: mcpAddress(port) } } },
    null,
    2,
  );

/** What a connected app can do, in the words a person would use. */
export const CONTROL_ABILITIES = [
  "See the preview picture",
  "Check mode, battery, storage, zoom and gimbal angle",
  "Start and stop recording",
  "Take photos",
  "Change the shooting mode",
  "Zoom",
  "Point, recenter and flip the gimbal",
  "Start and stop subject tracking",
] as const;

export interface ControlAddress {
  label: string;
  method: "GET" | "POST";
  url: string;
}

/** Plain web addresses for buttons and scripts that do not speak MCP. */
export function controlAddresses(port: number): ControlAddress[] {
  const at = (path: string) => `http://127.0.0.1:${port}/api/${path}`;
  return [
    { label: "Start recording", method: "POST", url: at("recording/start") },
    { label: "Stop recording", method: "POST", url: at("recording/stop") },
    { label: "Start or stop recording", method: "POST", url: at("recording/toggle") },
    { label: "Start or stop tracking", method: "POST", url: at("tracking/toggle") },
    { label: "See what the camera is doing", method: "GET", url: at("status") },
  ];
}
