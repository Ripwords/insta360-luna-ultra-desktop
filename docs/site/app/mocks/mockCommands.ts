import { CODE_GIMBAL_CONTROL } from "#layer/utils/gimbal";
import { decodeMessage, encodeMessage, MSG, type ProtoObject } from "#layer/utils/lunaProto";
import { createMockGimbal } from "./mockGimbal";

const CODE_TAKE_PICTURE = 3;
const CODE_START_CAPTURE = 4;
const CODE_STOP_CAPTURE = 5;
const CODE_SET_OPTIONS = 7;
const CODE_GET_OPTIONS = 8;
const CODE_SET_PHOTOGRAPHY_OPTIONS = 9;
const CODE_GET_PHOTOGRAPHY_OPTIONS = 10;
const CODE_GET_CURRENT_CAPTURE_STATUS = 15;
const CODE_GET_TIMELAPSE_OPTIONS = 17;
const CODE_SET_TIMELAPSE_OPTIONS = 18;
const CODE_START_TIMELAPSE = 22;
const CODE_STOP_TIMELAPSE = 23;

const asStringArray = (value: ProtoObject[string]): string[] =>
  Array.isArray(value) ? value.map(String) : [];

/**
 * The real camera stores photography options per function-mode, so the mock
 * keys them the same way — otherwise a setting changed in one mode would
 * wrongly appear in another and the demo would teach the wrong model.
 */
/**
 * The pro bar's chips read "Unknown" until the camera reports a value, which
 * is right on real hardware but reads as a broken demo. Seeding the default
 * video mode with a few settled choices — mirroring exactly what a real write would have left behind —
 * makes the embed look like a camera someone has actually been shooting
 * with. Deliberately partial: only the fields the pro bar visibly renders
 * as a placeholder when unset (see CameraProBar.vue's `chips` computed).
 */
const SEEDED_MODE = "FUNCTION_MODE_NORMAL_VIDEO";
const SEEDED_OPTIONS: ProtoObject = {
  color_mode: "COLOR_MODE_NORMAL",
  white_balance: "WB_5000K",
  white_balance_value: 5000,
  gamma_mode: "FILTER_LEICA_NATURAL",
  gimbal_options: { gimbal_mode: 2, gimbal_follow_speed: 2 },
  record_resolution: "RES_3840_2160P30",
  zoom_scale: 1,
  af_mode: "AF_CONTINUOUS",
  metering_mode: "METERING_MATRIX",
};

/** What a mode nobody has touched reports, so the demo has no "Unknown" in it. */
const UNTOUCHED: ProtoObject = {
  record_resolution: "RES_3840_2160P30",
  pano_aspect: "PANO_ASPECT_360",
  zoom_scale: 1,
};

export function createCommandChannel() {
  const options: ProtoObject = {
    lens_accessories_info: { lens_accessories_type: "LENS_STANDARD" },
  };
  let timelapse: ProtoObject = { lapseTime: 1000 };
  const perMode = new Map<string, ProtoObject>([
    [SEEDED_MODE, { ...SEEDED_OPTIONS }],
    [
      "FUNCTION_MODE_NORMAL_IMAGE",
      { photo_resolution: "PHOTO_4_3", live_photo: { state: 1 }, zoom_scale: 1 },
    ],
  ]);
  let gimbalOptions = SEEDED_OPTIONS.gimbal_options as ProtoObject;
  let recording: "NORMAL_CAPTURE" | "TIMELAPSE_CAPTURE" | null = null;
  let recordingStartedAt = 0;
  const gimbal = createMockGimbal();

  return async function command(code: number, body: Uint8Array): Promise<Uint8Array> {
    switch (code) {
      case CODE_SET_OPTIONS: {
        const request = decodeMessage(MSG.SetOptions, body);
        const optionTypes = asStringArray(request.option_types);
        Object.assign(options, (request.value as ProtoObject | undefined) ?? {});
        // Echoing back the requested types is what tells writeDeviceOptions
        // the write was accepted — an empty reply reads as a rejection and
        // useCameraSettings reverts the optimistic update.
        return encodeMessage(MSG.SetOptionsResp, { option_types: optionTypes });
      }

      case CODE_GET_OPTIONS:
        return encodeMessage(MSG.GetOptionsResp, { value: options });

      case CODE_SET_PHOTOGRAPHY_OPTIONS: {
        const request = decodeMessage(MSG.SetPhotographyOptions, body);
        const mode = String(request.function_mode ?? "unknown");
        const optionTypes = asStringArray(request.option_types);
        const current = perMode.get(mode) ?? { ...UNTOUCHED };
        const patch = (request.value as ProtoObject | undefined) ?? {};
        // Gimbal options arrive one at a time, and the camera keeps the others
        const gimbal = patch.gimbal_options as ProtoObject | undefined;
        Object.assign(current, patch);
        if (gimbal) {
          gimbalOptions = { ...gimbalOptions, ...gimbal };
          current.gimbal_options = gimbalOptions;
        }
        perMode.set(mode, current);
        // The schema names this field `success_types`, not `option_types` —
        // writePhotographyOptions reads exactly that field to decide whether
        // the write landed, so getting the name wrong silently breaks every
        // write-then-verify round trip in the pro bar.
        return encodeMessage(MSG.SetPhotographyOptionsResp, { success_types: optionTypes });
      }

      case CODE_GET_PHOTOGRAPHY_OPTIONS: {
        const request = decodeMessage(MSG.GetPhotographyOptions, body);
        const mode = String(request.function_mode ?? "unknown");
        return encodeMessage(MSG.GetPhotographyOptionsResp, {
          // What was asked for is how the app tells a zero from no answer
          option_types: asStringArray(request.option_types),
          value: perMode.get(mode) ?? { ...UNTOUCHED },
        });
      }

      case CODE_START_TIMELAPSE:
      case CODE_START_CAPTURE:
        recording = code === CODE_START_TIMELAPSE ? "TIMELAPSE_CAPTURE" : "NORMAL_CAPTURE";
        recordingStartedAt = Date.now();
        return new Uint8Array(0);

      case CODE_STOP_TIMELAPSE:
      case CODE_STOP_CAPTURE:
        recording = null;
        return new Uint8Array(0);

      case CODE_GET_TIMELAPSE_OPTIONS:
        return encodeMessage(MSG.GetTimelapseOptionsResp, { timelapse_options: timelapse });

      case CODE_SET_TIMELAPSE_OPTIONS:
        timelapse = decodeMessage(MSG.SetTimelapseOptions, body).timelapse_options as ProtoObject;
        return new Uint8Array(0);

      case CODE_GIMBAL_CONTROL:
        return gimbal(body);

      case CODE_TAKE_PICTURE:
        return new Uint8Array(0);

      case CODE_GET_CURRENT_CAPTURE_STATUS:
        return encodeMessage(MSG.GetCurrentCaptureStatusResp, {
          status: {
            state: recording ?? "NOT_CAPTURE",
            capture_time: recording ? Math.floor((Date.now() - recordingStartedAt) / 1000) : 0,
          },
        });

      default:
        return new Uint8Array(0);
    }
  };
}
