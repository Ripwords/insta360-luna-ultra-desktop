import { findMode, type CameraMode } from "~/utils/cameraModes";
import { MSG, decodeMessage, encodeMessage, type ProtoObject } from "~/utils/lunaProto";
import { getCameraTransport } from "~/utils/transport";

const CODE_TAKE_PICTURE = 3;
const CODE_START_CAPTURE = 4;
const CODE_STOP_CAPTURE = 5;
const CODE_GET_CURRENT_CAPTURE_STATUS = 15;
const CODE_GET_TIMELAPSE_OPTIONS = 17;
const CODE_SET_TIMELAPSE_OPTIONS = 18;
const CODE_START_TIMELAPSE = 22;
const CODE_STOP_TIMELAPSE = 23;

const TIMELAPSE_MODE = "MOBILE_TIMELAPSE_VIDEO";

/** The interval message has a duration of its own; this is its "no limit". */
const NO_LIMIT = 0xffffffff;

/**
 * The metadata block the official app sends when it stops a timelapse. It is
 * a list of empty entries; the bytes are as captured.
 */
const STOP_METADATA = [
  0x6a, 0x02, 0x30, 0x01, 0x9a, 0x01, 0x00, 0xaa, 0x01, 0x00, 0xba, 0x01, 0x00, 0xd2, 0x01, 0x00,
  0xe2, 0x02, 0x00, 0xba, 0x04, 0x00, 0x82, 0x0a, 0x00,
];

/**
 * What a capture state amounts to for someone at the controls. A `timed` shot
 * (self-timer, single, burst, pano) ends on its own. Only a `recording` has a stop.
 */
export type CaptureActivity = "idle" | "timed" | "recording";

export interface CaptureStatus {
  /** CameraCaptureState name, e.g. NOT_CAPTURE or NORMAL_CAPTURE. */
  state: string;
  /** Seconds elapsed in the current capture. */
  seconds: number;
  activity: CaptureActivity;
}

const TIMED_STATES = new Set([
  "SINGLE_SHOOTING",
  "HDR_SHOOTING",
  "SELF_TIMER_SHOOTING",
  "BURST_SHOOTING",
  "AEB_NIGHT_SHOOTING",
  "SINGLE_POWER_PANO_SHOOTING",
  "HDR_POWER_PANO_SHOOTING",
]);

/** A state with no name here counts as a recording, so that Stop stays in reach. */
export function captureActivity(state: string): CaptureActivity {
  if (state === "NOT_CAPTURE" || state === "SETTINGS_NEW_VALUE") return "idle";
  return TIMED_STATES.has(state) ? "timed" : "recording";
}

/** Timelapse has start and stop commands of its own. The rest name a capture mode. */
export type CaptureRoute = "timelapse" | (string & {});

export const routeOf = (mode: CameraMode | undefined): CaptureRoute =>
  mode?.id === "timelapse" ? "timelapse" : (mode?.captureMode ?? "Capture_MODE_NORMAL");

const ROUTE_BY_STATE: Record<string, CaptureRoute> = {
  TIMELAPSE_CAPTURE: "timelapse",
  PURE_RECORDING_CAPTURE: "Capture_MODE_PURE_VIDEO",
  SLOW_MOTION_CAPTURE: "Capture_MODE_SLOWMOTION",
  TIMESHIFT_CAPTURE: "Capture_MODE_TIMESHIFT",
};

/** How to stop a capture that was started elsewhere. */
export const stopRouteFor = (state: string, modeId: string): CaptureRoute =>
  ROUTE_BY_STATE[state] ?? routeOf(findMode(modeId));

export async function startRoute(route: CaptureRoute): Promise<void> {
  await (route === "timelapse" ? startTimelapse() : startCapture(route));
}

export async function stopRoute(route: CaptureRoute): Promise<void> {
  await (route === "timelapse" ? stopTimelapse() : stopCapture(route));
}

export async function startCapture(captureMode: string): Promise<void> {
  await getCameraTransport().command(
    CODE_START_CAPTURE,
    encodeMessage(MSG.StartCapture, { mode: captureMode }),
  );
}

export async function stopCapture(captureMode: string): Promise<void> {
  await getCameraTransport().command(
    CODE_STOP_CAPTURE,
    encodeMessage(MSG.StopCapture, { mode: captureMode }),
  );
}

export async function startTimelapse(): Promise<void> {
  await getCameraTransport().command(
    CODE_START_TIMELAPSE,
    encodeMessage(MSG.StartTimelapse, { mode: TIMELAPSE_MODE }),
  );
}

export async function stopTimelapse(): Promise<void> {
  const mode = encodeMessage(MSG.StartTimelapse, { mode: TIMELAPSE_MODE });
  await getCameraTransport().command(
    CODE_STOP_TIMELAPSE,
    Uint8Array.from([...mode, 0x12, STOP_METADATA.length, ...STOP_METADATA]),
  );
}

/** Milliseconds between timelapse frames, or null when the camera does not say. */
export async function readTimelapseInterval(): Promise<number | null> {
  const response = await getCameraTransport().command(
    CODE_GET_TIMELAPSE_OPTIONS,
    encodeMessage(MSG.GetTimelapseOptions, { mode: TIMELAPSE_MODE }),
  );
  const options = decodeMessage(MSG.GetTimelapseOptionsResp, response).timelapse_options as
    | ProtoObject
    | undefined;
  return typeof options?.lapseTime === "number" ? options.lapseTime : null;
}

export async function writeTimelapseInterval(ms: number): Promise<void> {
  await getCameraTransport().command(
    CODE_SET_TIMELAPSE_OPTIONS,
    encodeMessage(MSG.SetTimelapseOptions, {
      timelapse_options: { duration: NO_LIMIT, lapseTime: ms },
      mode: TIMELAPSE_MODE,
    }),
  );
}

export async function takePicture(mode = "NORMAL"): Promise<void> {
  await getCameraTransport().command(CODE_TAKE_PICTURE, encodeMessage(MSG.TakePicture, { mode }));
}

/**
 * Ask the camera what it is doing. This is the only trustworthy source for
 * whether a recording is running, because the record command's reply says only
 * that the request was understood. Null means the reply was empty, which is no
 * answer at all rather than "nothing is running".
 */
export async function readCaptureStatus(): Promise<CaptureStatus | null> {
  const response = await getCameraTransport().command(
    CODE_GET_CURRENT_CAPTURE_STATUS,
    new Uint8Array(0),
  );
  if (response.length === 0) return null;

  const decoded = decodeMessage(MSG.GetCurrentCaptureStatusResp, response);
  const status = (decoded.status as ProtoObject | undefined) ?? {};
  const state = String(status.state ?? "NOT_CAPTURE");
  return {
    state,
    seconds: typeof status.capture_time === "number" ? status.capture_time : 0,
    activity: captureActivity(state),
  };
}
