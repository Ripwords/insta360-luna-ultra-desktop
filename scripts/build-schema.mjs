#!/usr/bin/env node
// Trims scripts/luna-protocol-schema.json (the full extraction, 114 KB) down
// to what the app actually needs, and writes it into app/assets.
//
//   node scripts/build-schema.mjs

import fs from "node:fs";
import path from "node:path";

const ROOTS = [
  "insta360.messages.Options",
  "insta360.messages.PhotographyOptions",
  "insta360.messages.GetOptions",
  "insta360.messages.GetOptionsResp",
  "insta360.messages.SetOptions",
  "insta360.messages.SetOptionsResp",
  "insta360.messages.GetPhotographyOptions",
  "insta360.messages.GetPhotographyOptionsResp",
  "insta360.messages.SetPhotographyOptions",
  "insta360.messages.SetPhotographyOptionsResp",
  "insta360.messages.GetCurrentCaptureStatusResp",
  "insta360.messages.CameraCaptureStatus",
  "insta360.messages.StartCapture",
  "insta360.messages.StopCapture",
  "insta360.messages.TakePicture",
  "insta360.messages.GetTimelapseOptions",
  "insta360.messages.GetTimelapseOptionsResp",
  "insta360.messages.SetTimelapseOptions",
  "insta360.messages.StartTimelapse",
];

/** Enums reachable only through option-type lists, not through a field. */
const EXTRA_ENUMS = [
  "insta360.messages.OptionType",
  "insta360.messages.PhotographyOptionType",
  "insta360.messages.FunctionMode",
  "insta360.messages.CaptureMode",
  "insta360.messages.VideoSubMode",
  "insta360.messages.PhotoSubMode",
];

/**
 * Enums this camera numbers differently from the vendored extraction.
 *
 * The extraction is 2020-era and the Luna Ultra is not; where the two disagree,
 * the camera wins. Corrections live here rather than in the extraction itself so
 * that file stays a faithful record of what the vendor's protos say, and so each
 * override can carry the evidence that justifies it.
 *
 * Each entry REPLACES the enum outright — a merge would leave the stale numbers
 * behind, and a stale number that still resolves is worse than one that doesn't.
 */
const ENUM_OVERRIDES = {
  // Measured on firmware v1.0.238 by switching the mode on the camera and
  // diffing `color_mode` before and after (scripts/probe-colorspace.mjs):
  //
  //   Standard -> i-Log         color_mode  1 -> 2
  //   Standard -> Dolby Vision  color_mode  1 -> 5
  //
  // The extraction claimed NORMAL=0, LOG=1, VIVID=2, HDR=3. Every value had
  // shifted, so "i-Log" went out as 1 and put the camera in Standard, and the
  // camera's resting 1 read back as "i-Log" while it was plainly in Standard.
  //
  // 0, 3 and 4 were never observed and are deliberately left unnamed: an
  // unnamed value decodes to its number, which reads as "we don't know this"
  // instead of quietly mislabelling itself. There is no VIVID on this camera.
  "insta360.messages.PhotographyOptions.COLOR_MODE": {
    1: "COLOR_MODE_NORMAL",
    2: "COLOR_MODE_LOG",
    5: "COLOR_MODE_HDR",
  },

  // GammaMode is not a gamma curve on this camera — it is the Filter picker,
  // the Leica and cinematic looks. Measured on firmware v1.0.238 by stepping the
  // camera through all nine filters and diffing (probe-colorspace.mjs `series`).
  //
  // The extraction described a 2020 camera: STANDARD=0, LOG=1, VIVID=2, FLAT=3
  // then Urban/OceanBlue/Snow/Biking/NightLight up to 13. Not one of those
  // numbers is a filter here, and nothing at all lives on 1-13 — which is why
  // the app's "Gamma" dropdown offered four looks the camera does not have.
  //
  // The numbering is genuinely not contiguous, and Leica Chrome genuinely sits
  // at 36 among the film filters rather than beside its two siblings at 15/16.
  // Both were re-measured to be sure. Unobserved numbers stay unnamed.
  "insta360.messages.GammaMode": {
    0: "FILTER_NONE",
    15: "FILTER_LEICA_NATURAL",
    16: "FILTER_LEICA_VIVID",
    24: "FILTER_NC_FILM",
    26: "FILTER_CC_FILM",
    34: "FILTER_POS_FILM",
    35: "FILTER_NEG_FILM",
    36: "FILTER_LEICA_CHROME",
    37: "FILTER_CINEMATIC",
    38: "FILTER_FRESH",
  },

  // Wholly new: the extraction has no filter-intensity enum at all. Measured by
  // holding one cinematic filter and stepping only its strength, which moved
  // field 104 through 1/2/3 while gamma_mode stayed put. 0 was never observed.
  "insta360.messages.FilterIntensity": {
    1: "INTENSITY_LOW",
    2: "INTENSITY_MEDIUM",
    3: "INTENSITY_HIGH",
  },

  // Also wholly new. Pano is a SINGLE sub-mode (photo_sub_mode = 8, itself a
  // value the extraction cannot name) with an aspect setting, which is why the
  // extraction only ever had one PHOTO_INSTA_PANO and no notion of variants.
  //
  // Field 98 carries that aspect: 1 for 360, 4 for 2:1. It was separated from
  // its co-travellers by a negative control — changing the photo resolution in
  // ordinary Photo mode moved `photo_resolution` and `remaining_time` while
  // field 98 stayed at 1, so it tracks the aspect and not the shot size.
  //
  // 2, 3 and anything above 4 were never observed and stay unnamed.
  "insta360.messages.PanoAspect": {
    1: "PANO_ASPECT_360",
    4: "PANO_ASPECT_2_1",
  },

  // Measured by switching the capture mode on the camera and reading
  // `photo_sub_mode` back: Photo is 0, Pano is 8. The extraction puts
  // PHOTO_INSTA_PANO on 5, so selecting Pano sent 5, the camera did not
  // recognise it, and it sat in ordinary Photo mode looking like the feature was
  // broken. Everything downstream failed with it — pano_aspect was rejected
  // because the camera was never in Pano to apply it to.
  //
  // 100 is inferred rather than measured: `video_sub_mode` was observed at 100
  // for VIDEO_NONE, and mode detection needs a "nothing selected" sentinel to
  // test against. Every other stills mode this camera has (UltraPhoto in
  // particular) is unmeasured and deliberately absent.
  "insta360.messages.PhotoSubMode": {
    0: "PHOTO_SINGLE",
    8: "PHOTO_INSTA_PANO",
    100: "PHOTO_NONE",
  },

  // The next three come from other projects' captures of the official app on
  // firmware 1.1.15, not from our own probes. Unobserved values stay unnamed.
  "insta360.messages.AfMode": {
    1: "AF_SINGLE",
    3: "AF_CONTINUOUS",
    6: "AF_PRODUCT_SHOWCASE",
  },
  "insta360.messages.MeteringMode": {
    0: "METERING_MATRIX",
    1: "METERING_FACE_PRIORITY",
  },
  "insta360.messages.LensAccessoriesType": {
    0: "LENS_UNKNOWN",
    1: "LENS_STANDARD",
    2: "LENS_BLACK_MIST",
    3: "LENS_WIDE_ANGLE",
    4: "LENS_ADJUSTABLE_MACRO",
    5: "LENS_ANAMORPHIC",
    6: "LENS_STAR_FILTER",
    7: "LENS_ND_FILTER",
    8: "LENS_MACRO",
    9: "LENS_MACRO_5",
    10: "LENS_MACRO_11P6",
    11: "LENS_MACRO_21P5",
    12: "LENS_MACRO_38",
    13: "LENS_TELEPHOTO_50MM",
    14: "LENS_WIDE_ANGLE_180",
    15: "LENS_TELEPHOTO_85MM",
    16: "LENS_ND16",
    17: "LENS_ND32",
    18: "LENS_ND64",
  },
};

/**
 * Enum values this firmware adds to an enum the extraction otherwise gets right.
 *
 * Unlike ENUM_OVERRIDES these MERGE, because the existing entries are still
 * correct and only need extending.
 */
const ENUM_ADDITIONS = {
  // Resolutions this camera has and the extraction does not, each named from
  // what the camera's own screen showed while it was selected. The camera reuses
  // the extraction's id where one exists (3K 1:1 at 30 is still 121) and numbers
  // the rest from 258 upward, so these extend rather than replace.
  //
  "insta360.messages.VideoResolution": {
    258: "RES_3840_2160P48",
    260: "RES_1920_1080P48",
    433: "RES_3840_1632P120",
    434: "RES_3840_1632P100",
    435: "RES_3840_1632P60",
    437: "RES_3840_1632P48",
    438: "RES_3840_1632P30",
    439: "RES_3840_1632P25",
    440: "RES_3840_1632P24",
    446: "RES_3072_3072P60",
    447: "RES_3072_3072P50",
    436: "RES_3840_1632P50",
    // 2.7K is 2688x1520. Note 48fps sits outside the run at 331, the same way
    // every other 48fps variant is numbered apart from its family.
    242: "RES_2688_1520P120",
    243: "RES_2688_1520P100",
    244: "RES_2688_1520P60",
    245: "RES_2688_1520P50",
    331: "RES_2688_1520P48",
    246: "RES_2688_1520P30",
    247: "RES_2688_1520P25",
    248: "RES_2688_1520P24",
    // From here down: not measured by this project. OpenInstaCine set each one
    // over the phone protocol on firmware 1.1.15 and read it back
    // (docs/research in that repository).
    448: "RES_3072_3072P48",
    450: "RES_1728_3072P60",
    451: "RES_1728_3072P50",
    452: "RES_1728_3072P48",
    453: "RES_1728_3072P30",
    454: "RES_1728_3072P25",
    455: "RES_1728_3072P24",
    441: "RES_1520_2688P60",
    442: "RES_1520_2688P50",
    468: "RES_1520_2688P48",
    443: "RES_1520_2688P30",
    444: "RES_1520_2688P25",
    445: "RES_1520_2688P24",
    298: "RES_1080_1920P48",
  },

  // What a photo reads as on automatic, and what the UHD photo size writes.
  "insta360.messages.ExposureOptions.Program": { 5: "PHOTO_AUTO" },

  // Captured from the official app's photo size picker. The enum has no ids for
  // these; the names are what the picker shows.
  "insta360.messages.PhotoSize": {
    29: "PHOTO_16_9",
    30: "PHOTO_1_1",
    33: "PHOTO_UHD_4_3",
    34: "PHOTO_4_3",
    54: "PHOTO_9_16",
    56: "PHOTO_3_4",
  },

  // The official app reads 169 when it opens its capture screen. The number
  // and the accessory list come from the vendor's newer protos; no payload has
  // been recorded from a Luna yet.
  "insta360.messages.OptionType": {
    169: "LENS_ACCESSORIES_INFO",
  },

  // Seen in the storage notification while a card is formatted or mounted.
  "insta360.messages.CardState": {
    6: "STOR_CS_FORMATTING",
    7: "STOR_CS_MOUNTING",
    8: "STOR_CS_NOT_MOUNTED",
  },

  // Option type 104 carries filter intensity. Confirmed by asking for type 104
  // on its own and getting field 104 back — this protocol numbers option types
  // to match field numbers, and the `scan` sweep found that true for all 60
  // types this firmware has beyond the extraction's 54.
  "insta360.messages.PhotographyOptionType": {
    // The extraction ends here with a sentinel; newer firmware took the number.
    54: "TIMELAPSE_DURATION",
    77: "PHOTO_HDR_TYPE",
    85: "LIVE_PHOTO",
    91: "GIMBAL_OPTIONS",
    93: "AF_MODE",
    94: "AF_TRIGGER_PARAMS",
    98: "PANO_ASPECT",
    104: "FILTER_INTENSITY",
  },
};

/**
 * Fields this firmware has that the extraction's messages do not.
 *
 * Same reasoning as the enum overrides, one level down: without an entry here a
 * field decodes into `$unknown` and cannot be written at all, because encoding
 * resolves field numbers by name.
 */
const MESSAGE_ADDITIONS = {
  // Field 91 was called deep_track here until captures of the official app
  // showed which of its own controls writes each sub-field. Toggling Deep Track
  // moves gimbal_mode as a side effect, which is what misled the first reading.
  // Tracking itself is commands 237, 238 and 246 (app/utils/tracking.ts).
  "insta360.messages.GimbalOptions": {
    1: { name: "gimbal_rc_speed", type: "uint32", repeated: false },
    2: { name: "gimbal_follow_speed", type: "uint32", repeated: false },
    3: { name: "gimbal_track_sensitivity", type: "uint32", repeated: false },
    4: { name: "gimbal_mode", type: "uint32", repeated: false },
  },

  // A trigger, not a setting: writing it focuses once, reading it says nothing.
  // x and y are the top-left corner, all four as fractions of the frame.
  "insta360.messages.AfTriggerParams": {
    1: { name: "trigger", type: "uint32", repeated: false },
    2: { name: "x", type: "float", repeated: false },
    3: { name: "y", type: "float", repeated: false },
    4: { name: "width", type: "float", repeated: false },
    5: { name: "height", type: "float", repeated: false },
  },

  // 2 is on, 1 is off. Only this sub-field has been seen.
  "insta360.messages.LivePhoto": {
    2: { name: "state", type: "uint32", repeated: false },
  },

  "insta360.messages.LensAccessoriesInfo": {
    1: {
      name: "lens_accessories_type",
      type: "enum",
      repeated: false,
      ref: "insta360.messages.LensAccessoriesType",
    },
  },

  "insta360.messages.Options": {
    169: {
      name: "lens_accessories_info",
      type: "message",
      repeated: false,
      ref: "insta360.messages.LensAccessoriesInfo",
    },
  },

  "insta360.messages.PhotographyOptions": {
    // The extraction calls 46 a bool, metering_enable. The official app writes
    // it from a two-way picker: Matrix or Face Priority.
    46: {
      name: "metering_mode",
      type: "enum",
      repeated: false,
      ref: "insta360.messages.MeteringMode",
    },
    // Seconds. Zero is no limit.
    54: { name: "timelapse_duration", type: "uint32", repeated: false },
    // Rides along at 1 whenever the official app writes EV for a photo
    77: { name: "photo_hdr_type", type: "uint32", repeated: false },
    85: {
      name: "live_photo",
      type: "message",
      repeated: false,
      ref: "insta360.messages.LivePhoto",
    },
    91: {
      name: "gimbal_options",
      type: "message",
      repeated: false,
      ref: "insta360.messages.GimbalOptions",
    },
    93: {
      name: "af_mode",
      type: "enum",
      repeated: false,
      ref: "insta360.messages.AfMode",
    },
    94: {
      name: "af_trigger_params",
      type: "message",
      repeated: false,
      ref: "insta360.messages.AfTriggerParams",
    },
    98: {
      name: "pano_aspect",
      type: "enum",
      repeated: false,
      ref: "insta360.messages.PanoAspect",
    },
    104: {
      name: "filter_intensity",
      type: "enum",
      repeated: false,
      ref: "insta360.messages.FilterIntensity",
    },
  },
};

const full = JSON.parse(fs.readFileSync("scripts/luna-protocol-schema.json", "utf8"));

const messages = new Set();
const enums = new Set(EXTRA_ENUMS);

function walk(name) {
  if (messages.has(name) || !full.messages[name]) return;
  messages.add(name);
  for (const field of Object.values(full.messages[name])) {
    if (!field.ref) continue;
    if (full.messages[field.ref]) walk(field.ref);
    else if (full.enums[field.ref]) enums.add(field.ref);
  }
}
for (const root of ROOTS) walk(root);

const missing = ROOTS.filter((root) => !full.messages[root]);
if (missing.length > 0) {
  console.error("missing roots:", missing);
  process.exit(1);
}

// An override for an enum the app never reaches is dead weight that still reads
// as applied. Wholly new enums are exempt: they are pulled in by MESSAGE_ADDITIONS
// below, which walk() cannot see because it only reads the extraction.
const ADDED_REFS = Object.values(MESSAGE_ADDITIONS).flatMap((fields) =>
  Object.values(fields)
    .map((field) => field.ref)
    .filter(Boolean),
);
for (const ref of ADDED_REFS) {
  // A ref is either a message this file defines outright (Deep Track's nested
  // payload has no entry in the extraction at all) or an enum the overrides
  // above supply. Either way it is genuinely used, so register it.
  if (MESSAGE_ADDITIONS[ref]) messages.add(ref);
  else enums.add(ref);
}

const unusedOverrides = Object.keys(ENUM_OVERRIDES).filter((n) => !enums.has(n));
const unusedAdditions = Object.keys(ENUM_ADDITIONS).filter((n) => !enums.has(n));
const unusedMessages = Object.keys(MESSAGE_ADDITIONS).filter((n) => !messages.has(n));
if (unusedOverrides.length + unusedAdditions.length + unusedMessages.length > 0) {
  console.error("firmware corrections target things the app does not use:", {
    enums: [...unusedOverrides, ...unusedAdditions],
    messages: unusedMessages,
  });
  process.exit(1);
}

const trimmed = {
  messages: Object.fromEntries(
    [...messages].sort().map((n) => [n, { ...full.messages[n], ...MESSAGE_ADDITIONS[n] }]),
  ),
  enums: Object.fromEntries(
    [...enums]
      .sort()
      .filter((n) => full.enums[n] || ENUM_OVERRIDES[n])
      .map((n) => [n, { ...(ENUM_OVERRIDES[n] ?? full.enums[n]), ...ENUM_ADDITIONS[n] }]),
  ),
};

const out = path.join("app", "assets", "luna-protocol-schema.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(trimmed));
console.log(
  `wrote ${out}: ${messages.size} messages, ${enums.size} enums, ` +
    `${fs.statSync(out).size} bytes`,
);
for (const name of Object.keys(ENUM_OVERRIDES)) {
  console.log(`  enum replaced: ${name} (firmware numbering, not the extraction's)`);
}
for (const name of Object.keys(ENUM_ADDITIONS)) console.log(`  enum extended: ${name}`);
for (const name of Object.keys(MESSAGE_ADDITIONS)) console.log(`  fields added:  ${name}`);
