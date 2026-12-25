import {
  MSG,
  OPTION_TYPE,
  PHOTOGRAPHY_OPTION_TYPE,
  decodeMessage,
  encodeMessage,
  enumNames,
  type ProtoObject,
  type ProtoValue,
} from "~/utils/lunaProto";
import { getCameraTransport } from "~/utils/transport";

const CODE_SET_OPTIONS = 7;
const CODE_GET_OPTIONS = 8;
const CODE_SET_PHOTOGRAPHY_OPTIONS = 9;
const CODE_GET_PHOTOGRAPHY_OPTIONS = 10;

/**
 * Asking for every option type in one request risks a single unsupported
 * value spoiling the whole reply, which is exactly what the probe was built
 * to avoid. Batch, and merge what comes back.
 */
const BATCH = 12;

/**
 * Options the bulk read must leave out. The camera answers a request for the
 * Kelvin value wrongly when the white balance preset is in the same request,
 * the focus trigger is an action with nothing to read, and the lens has its
 * own reader in useLens.
 */
const READ_APART = new Set(["WHITE_BALANCE_VALUE", "AF_TRIGGER_PARAMS", "LENS_ACCESSORIES_INFO"]);

/** Photography zeros are spelled out: some settings ignore an omitted one. */
const EXPLICIT_ZEROS = new Set<string>([MSG.PhotographyOptions]);

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, i * size + size),
  );

export interface BatchedRead {
  /** What was answered, with the names of the answered option types in `$supported`. */
  options: ProtoObject;
  /** False when every reply was empty or missing. */
  answered: boolean;
  /** How many requests failed outright. */
  failed: number;
}

async function readBatched(
  code: number,
  requestMessage: string,
  responseMessage: string,
  optionTypeEnum: string,
  extra: ProtoObject,
  cancelled: () => boolean,
): Promise<BatchedRead> {
  const merged: ProtoObject = {};
  const supported: string[] = [];
  let failed = 0;

  // The trailing *_NUM entries are enum sentinels, not real options
  const types = enumNames(optionTypeEnum).filter(
    (name) => !name.endsWith("_NUM") && !READ_APART.has(name),
  );

  for (const batch of chunk(types, BATCH)) {
    if (cancelled()) break;
    let response: Uint8Array;
    try {
      response = await getCameraTransport().command(
        code,
        encodeMessage(requestMessage, { option_types: batch, ...extra }),
      );
    } catch {
      failed += 1;
      continue; // one bad batch must not lose the rest
    }
    if (response.length === 0) continue;
    const decoded = decodeMessage(responseMessage, response);
    for (const name of (decoded.option_types as string[] | undefined) ?? []) supported.push(name);
    Object.assign(merged, (decoded.value as ProtoObject | undefined) ?? {});
  }
  const answered = supported.length > 0 || Object.keys(merged).length > 0;
  merged.$supported = supported;
  return { options: merged, answered, failed };
}

const never = () => false;

export async function readPhotographyOptions(
  mode: string,
  cancelled: () => boolean = never,
): Promise<BatchedRead> {
  const read = await readBatched(
    CODE_GET_PHOTOGRAPHY_OPTIONS,
    MSG.GetPhotographyOptions,
    MSG.GetPhotographyOptionsResp,
    PHOTOGRAPHY_OPTION_TYPE,
    { function_mode: mode },
    cancelled,
  );
  if (cancelled()) return read;
  try {
    const kelvin = await readPhotographyOption(mode, "WHITE_BALANCE_VALUE");
    if (kelvin === null) return read;
    const $supported = [...((read.options.$supported as string[]) ?? []), "WHITE_BALANCE_VALUE"];
    return { ...read, options: { ...read.options, ...kelvin, $supported } };
  } catch {
    return { ...read, failed: read.failed + 1 };
  }
}

/**
 * Read back a single option. Used to verify a write actually landed: the
 * camera's `success_types` echo says it accepted the request, which is not
 * the same as having applied it. Null means the camera did not answer, which
 * is not the same as an answer that leaves out a zero.
 */
export async function readPhotographyOption(
  mode: string,
  optionType: string,
): Promise<ProtoObject | null> {
  const response = await getCameraTransport().command(
    CODE_GET_PHOTOGRAPHY_OPTIONS,
    encodeMessage(MSG.GetPhotographyOptions, {
      option_types: [optionType],
      function_mode: mode,
    }),
  );
  if (response.length === 0) return null;
  const decoded = decodeMessage(MSG.GetPhotographyOptionsResp, response);
  return (decoded.value as ProtoObject | undefined) ?? {};
}

/** Read back one device option, to verify a write the same way settings do. */
export async function readDeviceOption(optionType: string): Promise<ProtoObject | null> {
  const response = await getCameraTransport().command(
    CODE_GET_OPTIONS,
    encodeMessage(MSG.GetOptions, { option_types: [optionType] }),
  );
  if (response.length === 0) return null;
  const decoded = decodeMessage(MSG.GetOptionsResp, response);
  return (decoded.value as ProtoObject | undefined) ?? {};
}

export const readDeviceOptions = (cancelled: () => boolean = never): Promise<BatchedRead> =>
  readBatched(CODE_GET_OPTIONS, MSG.GetOptions, MSG.GetOptionsResp, OPTION_TYPE, {}, cancelled);

/**
 * The option type each photography field is asked for by, and what the camera
 * means when it answers without the field. proto3 leaves zeros out, so an
 * answered `gamma_mode` that is missing is FILTER_NONE. Fields with no `zero`
 * have no meaningful one, and stay unknown.
 */
const PHOTOGRAPHY_FIELDS: Record<string, { option: string; zero?: ProtoValue }> = {
  exposure_mode: { option: "EXPOSURE_MODE", zero: "EXP_MODE_AUTO" },
  exposure_bias: { option: "EXPOSURE_BIAS", zero: 0 },
  still_exposure: { option: "STILL_EXPOSURE_OPTIONS", zero: {} },
  video_exposure: { option: "VIDEO_EXPOSURE_OPTIONS", zero: {} },
  metering_mode: { option: "METERING_ENABLE", zero: "METERING_MATRIX" },
  white_balance: { option: "WHITE_BALANCE", zero: "WB_AUTO" },
  white_balance_value: { option: "WHITE_BALANCE_VALUE", zero: 0 },
  sharpness: { option: "SHARPNESS", zero: 0 },
  color_mode: { option: "COLOR_MODE" },
  gamma_mode: { option: "VIDEO_GAMMA_MODE", zero: "FILTER_NONE" },
  filter_intensity: { option: "FILTER_INTENSITY" },
  record_resolution: { option: "RECORD_RESOLUTION" },
  photo_resolution: { option: "PHOTO_RESOLUTION" },
  pano_aspect: { option: "PANO_ASPECT" },
  raw_capture_type: { option: "RAW_CAPTURE_TYPE", zero: "RAW_CAPTURE_TYPE_OFF" },
  live_photo: { option: "LIVE_PHOTO" },
  photography_self_timer: { option: "PHOTOGRAPHY_SELF_TIMER", zero: 0 },
  timelapse_duration: { option: "TIMELAPSE_DURATION", zero: 0 },
  zoom_scale: { option: "ZOOM_SCALE" },
};

/** What the camera says a setting is, or null when it has not said. */
export function reading(settings: ProtoObject, field: string): ProtoValue | null {
  const value = settings[field];
  if (value !== undefined) return value;
  const known = PHOTOGRAPHY_FIELDS[field];
  const answered = (settings.$supported as string[] | undefined) ?? [];
  return known && answered.includes(known.option) ? (known.zero ?? null) : null;
}

/**
 * Write a patch. The camera answers with the option types it accepted, which
 * is the only trustworthy confirmation — a silent success is not one.
 */
export async function writePhotographyOptions(
  mode: string,
  optionTypes: string[],
  patch: ProtoObject,
): Promise<string[]> {
  const response = await getCameraTransport().command(
    CODE_SET_PHOTOGRAPHY_OPTIONS,
    encodeMessage(
      MSG.SetPhotographyOptions,
      { option_types: optionTypes, value: patch, function_mode: mode },
      EXPLICIT_ZEROS,
    ),
  );
  if (response.length === 0) return [];
  const decoded = decodeMessage(MSG.SetPhotographyOptionsResp, response);
  return ((decoded.success_types as string[] | undefined) ?? []).map(String);
}

export async function writeDeviceOptions(
  optionTypes: string[],
  patch: ProtoObject,
): Promise<string[]> {
  const response = await getCameraTransport().command(
    CODE_SET_OPTIONS,
    encodeMessage(MSG.SetOptions, { option_types: optionTypes, value: patch }),
  );
  if (response.length === 0) return [];
  const decoded = decodeMessage(MSG.SetOptionsResp, response);
  return ((decoded.option_types as string[] | undefined) ?? []).map(String);
}
