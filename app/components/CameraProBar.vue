<script setup lang="ts">
import {
  composeResolution,
  durationLabel,
  isoLabel,
  isoSteps,
  kelvinLabel,
  messageFor,
  optionLabel,
  PHOTO_SIZES,
  resolutionLabel,
  resolutionParts,
  shutterLabel,
  shutterNameForSeconds,
  shutterSteps,
  type WheelStep,
} from "~/utils/cameraLabels";
import {
  aspectsFor,
  colorModesFor,
  filterHasIntensity,
  fpsFor,
  sizesFor,
  supportsColorMode,
  supportsFilter,
  supportsPanoAspect,
} from "~/utils/cameraCapabilities";
import type { PickerColumn } from "~/components/CameraPicker.vue";
import { FEATURES } from "~/utils/features";
import { enumNames } from "~/utils/lunaProto";
import { reading } from "~/utils/lunaSettings";

/**
 * The settings of the current mode, gathered into a few readings the way they are
 * thought of: the format, the look, the exposure. Each opens one panel.
 */
const {
  settings,
  mode: bank,
  isSaving,
  status,
  adjusted,
  loading,
  loadFailed,
  reload,
  update,
  setExposure,
  setWhiteBalanceKelvin,
  setColorMode,
  setFilter,
  setFilterIntensity,
  exposureField,
  setExposureBias,
  setPhotoSize,
  setLivePhoto,
} = useCameraSettings();
const { current, modeId, locked, lockReason } = useCameraCapture();
const { interval, loadInterval, setInterval: setTimelapseInterval } = useTimelapse();

watch(modeId, (id) => id === "timelapse" && void loadInterval(), { immediate: true });

type ChipId =
  | "iso"
  | "shutter"
  | "ev"
  | "colour"
  | "filter"
  | "strength"
  | "aspect"
  | "res"
  | "fps"
  | "ratio"
  | "wb"
  | "sharpness"
  | "photoSize"
  | "timer"
  | "raw"
  | "live"
  | "interval"
  | "duration";

const open = ref<string | null>(null);

/** What the camera says a setting is, as a picker value. Undefined when it has not said. */
function read(field: string): string | undefined {
  const value = reading(settings.value, field);
  return value === null || typeof value === "object" ? undefined : String(value);
}
/** One number out of a setting that holds several. Left out means zero. */
function readPart(field: string, part: string): number | undefined {
  const value = reading(settings.value, field);
  if (value === null || typeof value !== "object") return;
  return Number(Object.entries(value).find(([key]) => key === part)?.[1] ?? 0);
}

// Exposure lives in video_exposure, or still_exposure for photos: iso (0 = Auto) and shutter_speed as raw
// seconds (0 = Auto). Map the seconds back to a wheel step for display.
const iso = computed(() => readPart(exposureField.value, "iso"));
const shutter = computed(() => {
  const seconds = readPart(exposureField.value, "shutter_speed");
  return seconds === undefined ? undefined : shutterNameForSeconds(seconds);
});

/** The camera's EV compensation is in 1/3 stops (0, 0.3, 0.7, 1.0, …). We send
 * exposure_bias as a signed count of thirds and label it as the EV it shows. */
const evLabel = (thirds: number): string => {
  if (!thirds) return "0";
  const ev = (Math.round((thirds / 3) * 10) / 10).toFixed(1);
  return thirds > 0 ? `+${ev}` : ev;
};
const evSteps = Array.from({ length: 25 }, (_, i) => {
  const thirds = i - 12; // ±4.0 EV in 1/3 stops, matching the camera's dial
  return { value: String(thirds), label: evLabel(thirds) };
});

/** The camera's white balance dial: Auto plus 2000 to 10000 K in 200 K steps. */
const wbSteps = [
  { value: "0", label: "Auto" },
  ...Array.from({ length: 41 }, (_, i) => {
    const k = 2000 + i * 200;
    return { value: String(k), label: kelvinLabel(k) };
  }),
];
const sharpnessSteps = [
  { value: "0", label: "Low" },
  { value: "1", label: "Medium" },
  { value: "2", label: "High" },
];

/**
 * Colour mode's choices depend on the capture mode — PureVideo has no i-Log —
 * so the wheel is built from the capability table rather than the whole enum.
 */
const colourSteps = computed(() =>
  colorModesFor(modeId.value).map((value) => ({ value, label: optionLabel(value) })),
);

/**
 * The Filter picker, which the camera keeps on `gamma_mode`. Presented in the
 * camera's own order — the three Leica profiles, then the six cinematic looks —
 * rather than by enum number, which interleaves them (Leica Chrome is 36, in
 * amongst the film filters).
 */
const FILTER_ORDER = [
  "FILTER_NONE",
  "FILTER_LEICA_NATURAL",
  "FILTER_LEICA_VIVID",
  "FILTER_LEICA_CHROME",
  "FILTER_POS_FILM",
  "FILTER_NEG_FILM",
  "FILTER_CC_FILM",
  "FILTER_NC_FILM",
  "FILTER_FRESH",
  "FILTER_CINEMATIC",
];

const filterSteps = computed(() => {
  const known = new Set(enumNames("insta360.messages.GammaMode"));
  return FILTER_ORDER.filter((value) => known.has(value)).map((value) => ({
    value,
    label: optionLabel(value),
  }));
});

/** The current resolution taken apart, so the three pickers each show their own axis. */
const currentRes = computed(() => resolutionParts(read("record_resolution") ?? ""));

const sizeSteps = computed(() => sizesFor(modeId.value).map((value) => ({ value, label: value })));
const aspectRatioSteps = computed(() =>
  currentRes.value
    ? aspectsFor(modeId.value, currentRes.value.size).map((value) => ({ value, label: value }))
    : [],
);
const fpsSteps = computed(() =>
  currentRes.value
    ? fpsFor(modeId.value, currentRes.value.size, currentRes.value.aspect).map((value) => ({
        value: String(value),
        label: `${value} fps`,
      }))
    : [],
);

/**
 * Changing one axis has to land on a combination that exists: 8K has no 120fps,
 * so arriving from 4K120 keeps the framerate only if 8K has it, and otherwise
 * takes that size's fastest. Same for aspect.
 */
function chooseResolution(next: Partial<{ size: string; aspect: string; fps: number }>) {
  const wanted = { ...currentRes.value, ...next };
  if (!wanted.size) return;
  const aspects = aspectsFor(modeId.value, wanted.size);
  const aspect = aspects.find((value) => value === wanted.aspect) ?? aspects[0];
  if (!aspect) return;
  const rates = fpsFor(modeId.value, wanted.size, aspect);
  const fps = rates.find((value) => value === wanted.fps) ?? rates[0];
  if (!fps) return;

  const name = composeResolution(wanted.size, aspect, fps);
  if (name) void update("RECORD_RESOLUTION", "record_resolution", name);
}

const aspectSteps = computed(() =>
  enumNames("insta360.messages.PanoAspect").map((value) => ({
    value,
    label: optionLabel(value),
  })),
);

const strengthSteps = computed(() =>
  enumNames("insta360.messages.FilterIntensity").map((value) => ({
    value,
    label: optionLabel(value),
  })),
);

const filtersAvailable = computed(() =>
  supportsFilter({
    modeId: modeId.value,
    resolution: read("record_resolution"),
    colorMode: read("color_mode"),
  }),
);
const strengthAvailable = computed(
  () => filtersAvailable.value && filterHasIntensity(read("gamma_mode")),
);

const timerSteps = [
  { value: "0", label: "Off" },
  { value: "3", label: "3 s" },
  { value: "5", label: "5 s" },
];
const rawSteps = [
  { value: "RAW_CAPTURE_TYPE_OFF", label: "JPG" },
  { value: "RAW_CAPTURE_TYPE_DNG", label: "JPG + RAW" },
];
const liveSteps = [
  { value: "1", label: "Off" },
  { value: "2", label: "On" },
];
const intervalSteps = [1, 2, 3, 5, 10, 15, 30, 60].map((value) => ({
  value: String(value * 1000),
  label: durationLabel(value),
}));
const durationSteps = [
  { value: "0", label: "No limit" },
  ...[5, 10, 30, 60, 120, 180, 300, 600].map((minutes) => ({
    value: String(minutes * 60),
    label: durationLabel(minutes * 60),
  })),
];

/** Chips that only make sense in some capture modes. The rest show in all of them. */
const ONLY_IN: Partial<Record<ChipId, string[]>> = {
  photoSize: ["photo"],
  timer: ["photo"],
  raw: ["photo"],
  live: ["photo"],
  interval: ["timelapse"],
  duration: ["timelapse", "timeshift"],
};

interface Chip {
  id: ChipId;
  label: string;
  /** The setting it changes, which is also what its verdict is filed under. */
  field: string;
  steps: WheelStep[];
  /** What the camera says it is on. Undefined when it has not said. */
  current: string | undefined;
  /** For a value that is none of the steps. */
  name?: (value: string) => string;
}

const chips = computed(() =>
  (
    [
      {
        id: "interval",
        label: "Interval",
        field: TIMELAPSE_INTERVAL_FIELD,
        steps: intervalSteps,
        current: interval.value?.toString(),
        name: (value) => durationLabel(Number(value) / 1000),
      },
      {
        id: "duration",
        label: "Duration",
        field: "timelapse_duration",
        steps: durationSteps,
        current: read("timelapse_duration"),
        name: (value) => durationLabel(Number(value)),
      },
      {
        // Three axes rather than one list of every combination: 37 entries in a
        // strip is a scroll-hunt, and you end up passing 8K to reach 1080p60.
        id: "res",
        label: "Resolution",
        field: "record_resolution",
        steps: sizeSteps.value,
        current: currentRes.value?.size ?? read("record_resolution"),
        name: (value) => (currentRes.value ? value : resolutionLabel(value)),
      },
      {
        id: "fps",
        label: "Frame rate",
        field: "record_resolution",
        steps: fpsSteps.value,
        current: currentRes.value?.fps.toString(),
        name: (value) => `${value} fps`,
      },
      {
        id: "ratio",
        label: "Aspect ratio",
        field: "record_resolution",
        steps: aspectRatioSteps.value,
        current: currentRes.value?.aspect,
      },
      {
        id: "photoSize",
        label: "Photo size",
        field: "photo_resolution",
        steps: PHOTO_SIZES,
        current: read("photo_resolution"),
      },
      {
        id: "raw",
        label: "File type",
        field: "raw_capture_type",
        steps: rawSteps,
        current: read("raw_capture_type"),
      },
      {
        id: "live",
        label: "Live photo",
        field: "live_photo",
        steps: liveSteps,
        current: readPart("live_photo", "state")?.toString(),
        name: () => "Unknown",
      },
      {
        id: "timer",
        label: "Self-timer",
        field: "photography_self_timer",
        steps: timerSteps,
        current: read("photography_self_timer"),
        name: (value) => durationLabel(Number(value)),
      },
      {
        id: "aspect",
        label: "Aspect ratio",
        field: "pano_aspect",
        steps: aspectSteps.value,
        current: read("pano_aspect"),
      },
      {
        id: "colour",
        label: "Color",
        field: "color_mode",
        steps: colourSteps.value,
        current: read("color_mode"),
      },
      {
        id: "filter",
        label: "Filter",
        field: "gamma_mode",
        steps: filterSteps.value,
        current: read("gamma_mode"),
      },
      {
        id: "strength",
        label: "Filter strength",
        field: "filter_intensity",
        steps: strengthSteps.value,
        current: read("filter_intensity"),
      },
      {
        id: "iso",
        label: "ISO",
        field: exposureField.value,
        steps: isoSteps(),
        current: iso.value?.toString(),
        name: (value) => isoLabel(Number(value)),
      },
      {
        id: "shutter",
        label: "Shutter speed",
        field: exposureField.value,
        steps: shutterSteps(),
        current: shutter.value,
        name: shutterLabel,
      },
      {
        id: "ev",
        label: "Brightness",
        field: "exposure_bias",
        steps: evSteps,
        current: read("exposure_bias"),
        name: (value) => evLabel(Number(value)),
      },
      {
        id: "wb",
        label: "White balance",
        field: "white_balance_value",
        steps: wbSteps,
        current: read("white_balance_value"),
        name: (value) => kelvinLabel(Number(value)),
      },
      {
        id: "sharpness",
        label: "Sharpness",
        field: "sharpness",
        steps: sharpnessSteps,
        current: read("sharpness"),
      },
    ] satisfies Chip[] as Chip[]
  )
    .filter((chip) => {
      const modes = ONLY_IN[chip.id];
      if (modes) return modes.includes(modeId.value);
      if (chip.id === "colour") return FEATURES.colorMode && supportsColorMode(modeId.value);
      if (chip.id === "filter") return filtersAvailable.value;
      if (chip.id === "strength") return strengthAvailable.value;
      if (chip.id === "aspect") return supportsPanoAspect(modeId.value);
      // No measured resolutions for this mode means no picker, rather than one
      // offering numbers the camera may not take
      if (chip.id === "res") return chip.steps.length > 0;
      if (chip.id === "fps") return sizeSteps.value.length > 0 && chip.current !== undefined;
      // Only worth a chip where the size actually has more than one aspect
      if (chip.id === "ratio") return chip.steps.length > 1;
      return true;
    })
    .map((chip) => {
      const listed = chip.steps.find((step) => step.value === chip.current);
      const value =
        chip.current === undefined
          ? "Unknown"
          : (listed?.label ?? (chip.name ?? optionLabel)(chip.current));
      // A mode with one valid setting is normally read-only. If the camera
      // reports a different value, let the user keep it or correct it.
      const steps =
        chip.steps.length === 1 && chip.current !== undefined && !listed
          ? [{ value: chip.current, label: `Keep ${value}` }, ...chip.steps]
          : chip.steps;
      return {
        ...chip,
        value,
        steps,
        /** The camera is on something this mode does not list. */
        conflict: chip.current !== undefined && !listed && ONE_OF_A_LIST.has(chip.id),
        editable: steps.length > 1,
      };
    }),
);

type ShownChip = (typeof chips.value)[number];

/** Settings where the steps are all there is, and not just the usual stops. */
const ONE_OF_A_LIST = new Set<ChipId>(["res", "fps", "ratio", "colour"]);

const NOTES: Partial<Record<ChipId, string>> = {
  iso: "Higher is brighter, with more grain.",
  shutter: "Faster freezes movement. Slower lets in more light.",
  ev: "Above 0 is brighter. Below 0 is darker.",
  wb: "Higher is warmer. Lower is cooler.",
  photoSize: "Choosing 4:3 UHD sets exposure back to Auto.",
};

function noteFor(chip: ShownChip): string | null {
  if (chip.conflict) {
    return `The camera reports ${chip.value}, which this mode does not offer.`;
  }
  return NOTES[chip.id] ?? null;
}
const lockFor = (chip: ShownChip): string | null =>
  locked.value && locksDuringCapture(chip.field) ? lockReason.value : null;

interface Group {
  label: string;
  ids: ChipId[];
  width?: string;
  /** The short reading. Left out, it is every value in turn. */
  read?: (chips: ShownChip[]) => string[];
}

/**
 * What every mode has comes first, each as wide as its usual longest reading, so
 * it stays put when the mode changes. A setting on its default says nothing, so
 * only what was changed is read out.
 */
const GROUPS: Group[] = [
  {
    label: "Format",
    ids: ["res", "fps", "ratio", "photoSize", "raw", "aspect"],
    width: "sm:min-w-41",
  },
  {
    label: "Look",
    ids: ["colour", "filter", "strength", "sharpness"],
    read: readLook,
    width: "sm:min-w-32",
  },
  { label: "Exposure", ids: ["iso", "shutter", "ev"], read: readExposure, width: "sm:min-w-28" },
  { label: "White balance", ids: ["wb"], width: "sm:min-w-32" },
  { label: "Timing", ids: ["interval", "duration"], read: readTiming },
  { label: "Live photo", ids: ["live"] },
  { label: "Self-timer", ids: ["timer"] },
];

function readTiming(shown: ShownChip[]) {
  const every = shown.find(({ id }) => id === "interval");
  const length = shown.find(({ id }) => id === "duration");
  return [
    ...(every ? [every.current === undefined ? every.value : `Every ${every.value}`] : []),
    ...(length ? [length.current === "0" || !every ? length.value : `for ${length.value}`] : []),
  ];
}

const PLAIN_LOOK: Partial<Record<ChipId, string>> = {
  colour: "COLOR_MODE_NORMAL",
  filter: "FILTER_NONE",
};

function readLook(shown: ShownChip[]) {
  const main = shown.filter(({ id }) => id === "colour" || id === "filter");
  const said = (main.length ? main : shown).filter(
    ({ id, current: value }) => value === undefined || value !== PLAIN_LOOK[id],
  );
  return said.length ? said.map(({ value }) => value) : ["Standard"];
}

function readExposure(shown: ShownChip[]) {
  const [isoChip, shutterChip, evChip] = (["iso", "shutter", "ev"] as const).map((id) =>
    shown.find((chip) => chip.id === id),
  );
  if (isoChip?.current === undefined || shutterChip?.current === undefined) return ["Unknown"];
  const isoAuto = isoChip.value === "Auto";
  const shutterAuto = shutterChip.value === "Auto";
  const reading = [
    ...(isoAuto ? [] : [`ISO ${isoChip.value}`]),
    ...(shutterAuto ? [] : [shutterChip.value]),
  ];
  if (isoAuto && shutterAuto) reading.push("Auto");
  if (evChip?.current !== undefined && evChip.value !== "0") reading.push(`${evChip.value} EV`);
  return reading;
}

/** Half the frame time, the usual shutter for natural movement. */
const usualShutter = computed(() => shutterNameForSeconds(1 / (2 * (currentRes.value?.fps ?? 30))));

const groups = computed(() =>
  GROUPS.flatMap(({ label, ids, width, read: readOut }) => {
    const shown = chips.value.filter(({ id }) => ids.includes(id));
    if (shown.length === 0) return [];
    const known = shown.some((chip) => chip.current !== undefined);
    const columns: PickerColumn[] = shown.map((chip) => ({
      id: chip.id,
      label: chip.label,
      steps: chip.steps,
      current: chip.current,
      pinned: chip.steps[0]?.label === "Auto",
      openAt: chip.id === "shutter" && chip.value === "Auto" ? usualShutter.value : undefined,
      value: chip.value,
      editable: chip.editable,
      note: noteFor(chip),
      locked: lockFor(chip),
      mark: markFor(chip),
    }));
    return {
      label,
      width,
      columns,
      values: known
        ? [...new Set(readOut?.(shown) ?? shown.map(({ value }) => value))]
        : ["Unknown"],
      editable: shown.some((chip) => chip.editable),
      mark: columns.find(({ mark }) => mark)?.mark ?? null,
      locked: columns.every(({ locked: reason }) => reason) ? columns[0]!.locked : null,
    };
  }),
);

// A panel belongs to the mode it was opened in, and to a reading that is still there
watch([modeId, bank], () => (open.value = null));
watch(groups, (shown) => {
  if (!shown.some((group) => group.label === open.value && group.editable)) open.value = null;
});

function onSelect(id: string, value: string) {
  const chip = chips.value.find((one) => one.id === id);
  if (chip) choose(chip, value);
}

function choose(chip: ShownChip, value: string) {
  if (chip.conflict && chip.current === value) return;
  switch (chip.id) {
    case "iso":
      return void setExposure({ iso: Number(value) });
    case "shutter":
      return void setExposure({ shutter_speed: value });
    case "ev":
      return void setExposureBias(Number(value));
    case "colour":
      return void setColorMode(value);
    case "filter":
      return void setFilter(value);
    case "strength":
      return void setFilterIntensity(value);
    case "aspect":
      return void update("PANO_ASPECT", "pano_aspect", value);
    case "res":
      return chooseResolution({ size: value });
    case "fps":
      return chooseResolution({ fps: Number(value) });
    case "ratio":
      return chooseResolution({ aspect: value });
    case "wb":
      return void setWhiteBalanceKelvin(Number(value));
    case "sharpness":
      return void update("SHARPNESS", "sharpness", Number(value));
    case "photoSize":
      return void setPhotoSize(value);
    case "timer":
      return void update("PHOTOGRAPHY_SELF_TIMER", "photography_self_timer", Number(value));
    case "raw":
      return void update("RAW_CAPTURE_TYPE", "raw_capture_type", value);
    case "live":
      return void setLivePhoto(value === "2");
    case "interval":
      return void setTimelapseInterval(Number(value));
    case "duration":
      return void update("TIMELAPSE_DURATION", "timelapse_duration", Number(value));
  }
}

const VERDICTS = {
  applied: { icon: "i-lucide-check", color: "text-green-400" },
  differs: { icon: "i-lucide-arrow-left-right", color: "text-amber-400" },
  assumed: { icon: "i-lucide-circle-help", color: "text-white/80" },
  rejected: { icon: "i-lucide-x", color: "text-white" },
} as const;

/**
 * What did not go as asked, or moved without being asked. Refusals are reported
 * by the page, and where the zoom ended up is already on its dial.
 */
const remarks = computed(() => {
  const differing = Object.entries(status.value)
    .filter(([field, entry]) => entry.outcome === "differs" && field !== "zoom_scale")
    .map(([field, entry]) => messageFor(field, "differs", entry.actual));
  return adjusted.value ? [...differing, adjusted.value] : differing;
});

/** The one mark a chip can carry, with what it means in words. */
function markFor(chip: ShownChip): { icon: string; color: string; text: string } | null {
  if (isSaving(chip.field)) {
    return {
      icon: "i-lucide-loader-circle",
      color: "text-white motion-safe:animate-spin",
      text: "Changing",
    };
  }
  const entry = status.value[chip.field];
  if (entry) {
    return {
      ...VERDICTS[entry.outcome],
      text: messageFor(chip.field, entry.outcome, entry.actual),
    };
  }
  if (!chip.conflict) return null;
  return {
    icon: "i-lucide-triangle-alert",
    color: "text-amber-400",
    text: "Not offered in this mode",
  };
}
</script>

<template>
  <div class="min-w-0" role="group" :aria-label="`${current.label} settings`">
    <div v-if="loadFailed" class="flex flex-wrap items-center gap-3 pb-2 text-sm text-white">
      <span role="status">Some settings could not be read from the camera.</span>
      <UButton color="neutral" variant="solid" size="md" label="Retry" :loading @click="reload" />
    </div>
    <div role="status">
      <p v-if="remarks.length > 0" class="pb-2 text-sm text-white">
        {{ remarks.join(" ") }}
      </p>
    </div>

    <!-- Pulled left by its own padding, so the text lines up with the modes above -->
    <div class="-ml-2.5 flex flex-wrap items-start gap-x-1 gap-y-1 max-sm:grid max-sm:grid-cols-2">
      <template v-for="group in groups" :key="group.label">
        <CameraPicker
          v-if="group.editable"
          v-slot="{ open: panelOpen }"
          :label="group.label"
          :columns="group.columns"
          :open="open === group.label"
          @update:open="(value) => (open = value ? group.label : null)"
          @select="onSelect"
        >
          <CameraProChip
            :label="group.label"
            :values="group.values"
            :mark="group.mark"
            :locked="group.locked"
            :open="panelOpen"
            :class="group.width"
          />
        </CameraPicker>
        <CameraProChip
          v-else
          :label="group.label"
          :values="group.values"
          :mark="group.mark"
          :editable="false"
          :class="group.width"
        />
      </template>
    </div>
  </div>
</template>
