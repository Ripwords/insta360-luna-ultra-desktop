<script setup lang="ts">
import {
  colorModesFor,
  filterHasIntensity,
  supportsColorMode,
  supportsFilter,
} from "~/utils/cameraCapabilities";
import { CONTROL_SECTIONS, type Control, type ControlSection } from "~/utils/cameraControls";
import { messageFor, optionLabel, valueLabel, visibleEnumNames } from "~/utils/cameraLabels";
import { FEATURES } from "~/utils/features";
import type { ProtoValue } from "~/utils/lunaProto";
import { reading } from "~/utils/lunaSettings";

const {
  settings,
  device,
  isSaving,
  status,
  update,
  updateDevice,
  setWhiteBalance,
  setColorMode,
  setFilter,
  setFilterIntensity,
} = useCameraSettings();
const { modeId, locked, lockReason } = useCameraCapture();

/**
 * Each control reports what the camera said when the value was read straight
 * back, because plenty of these change nothing you can see in the preview.
 */
const VERDICTS = {
  applied: { icon: "i-lucide-check", color: "text-success" },
  differs: { icon: "i-lucide-arrow-left-right", color: "text-warning" },
  assumed: { icon: "i-lucide-circle-help", color: "text-muted" },
  rejected: { icon: "i-lucide-x", color: "text-error" },
} as const;

const markFor = (field: string) => {
  const entry = status.value[field];
  return entry
    ? { ...VERDICTS[entry.outcome], text: messageFor(field, entry.outcome, entry.actual) }
    : null;
};

const valueOf = (control: Control): ProtoValue | null =>
  control.scope === "device"
    ? (device.value[control.field] ?? null)
    : reading(settings.value, control.field);

const text = (field: string): string | undefined => {
  const value = reading(settings.value, field);
  return value === null ? undefined : String(value);
};

const filtersAvailable = computed(() =>
  supportsFilter({
    modeId: modeId.value,
    resolution: text("record_resolution"),
    colorMode: text("color_mode"),
  }),
);

/**
 * Drop controls behind an off feature flag, and ones the camera has no picker
 * for in its current state. The camera parses every one of these option types
 * regardless, so its `$supported` list cannot tell us any of this — only the
 * manual can, backed by what the camera was measured to do.
 */
const visibleControls = (section: ControlSection): Control[] =>
  section.controls.filter((control) => {
    if (control.field === "color_mode") {
      return FEATURES.colorMode && supportsColorMode(modeId.value);
    }
    // No filters in Dolby Vision, nor above 4K60 — the picker goes with them
    if (control.field === "gamma_mode") {
      return filtersAvailable.value;
    }
    // Strength belongs to the six cinematic filters and nothing else
    if (control.field === "filter_intensity") {
      return filtersAvailable.value && filterHasIntensity(text("gamma_mode"));
    }
    return true;
  });

const asOptions = (values: string[]) =>
  values.map((value) => ({ label: optionLabel(value), value }));

/**
 * Colour mode's choices narrow with the capture mode (PureVideo cannot do
 * i-Log), so it asks the capability table rather than the raw enum.
 */
const optionsFor = (control: Control) =>
  control.field === "color_mode"
    ? asOptions(colorModesFor(modeId.value))
    : asOptions(visibleEnumNames(control.values!));

const apply = (control: Control, value: ProtoValue) => {
  // White balance and colour profile each need a companion field written in the
  // same request, so they go through dedicated setters rather than the generic
  // single-field write.
  if (control.field === "white_balance") return setWhiteBalance(String(value));
  if (control.field === "color_mode") return setColorMode(String(value));
  // Filter and strength need the colour mode re-asserted alongside them, or the
  // camera stores them without applying while it is in i-Log
  if (control.field === "gamma_mode") return setFilter(String(value));
  if (control.field === "filter_intensity") return setFilterIntensity(String(value));
  return control.scope === "device"
    ? updateDevice(control.option, control.field, value)
    : update(control.option, control.field, value);
};

/**
 * Before any read we know nothing, so leave everything enabled rather than
 * greying out controls that may well work.
 */
const supported = computed(
  () => new Set((settings.value.$supported as string[] | undefined) ?? []),
);
const isSupported = (control: Control) =>
  control.scope === "device" || supported.value.size === 0 || supported.value.has(control.option);

const isDisabled = (control: Control) =>
  !isSupported(control) ||
  isSaving(control.field) ||
  (locked.value && locksDuringCapture(control.field));

const asString = (control: Control): string | undefined => {
  const value = valueOf(control);
  return value === null ? undefined : String(value);
};

/** A number left out of an answer is zero. Without an answer it is unknown. */
const asNumber = (control: Control): number | null => {
  const value = valueOf(control);
  if (value !== null) return Number(value);
  return supported.value.has(control.option) ? 0 : null;
};

/** A picker with one choice is only something to read. */
const isFixed = (control: Control) => {
  const options = optionsFor(control);
  return options.length === 1 && [undefined, options[0]!.value].includes(asString(control));
};
</script>

<template>
  <div class="space-y-8">
    <p v-if="locked && lockReason" role="status" class="text-sm text-muted">
      {{ lockReason }}
    </p>

    <section v-for="section in CONTROL_SECTIONS" :key="section.title" class="space-y-3">
      <h3 class="text-sm font-medium text-muted">{{ section.title }}</h3>

      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField
          v-for="control in visibleControls(section)"
          :key="control.field"
          :help="control.hint"
          :ui="{ help: 'text-sm' }"
        >
          <template #label>
            <span class="flex items-center gap-1.5">
              {{ control.label }}
              <span
                v-if="markFor(control.field)"
                class="flex"
                :title="markFor(control.field)!.text"
              >
                <UIcon
                  :name="markFor(control.field)!.icon"
                  :class="markFor(control.field)!.color"
                  class="size-3.5"
                  aria-hidden="true"
                />
                <span class="sr-only">{{ markFor(control.field)!.text }}</span>
              </span>
            </span>
          </template>

          <template v-if="control.kind === 'select'">
            <p v-if="isFixed(control)" class="text-sm">
              {{ asString(control) ? valueLabel(control.field, asString(control)!) : "Unknown" }}
            </p>
            <USelect
              v-else
              :model-value="asString(control)"
              :items="optionsFor(control)"
              placeholder="Unknown"
              :disabled="isDisabled(control)"
              :loading="isSaving(control.field)"
              class="w-full"
              @update:model-value="(value: string) => apply(control, value)"
            />
          </template>

          <USwitch
            v-else-if="control.kind === 'toggle'"
            :model-value="Boolean(valueOf(control))"
            :label="valueOf(control) === null ? 'Unknown' : undefined"
            :disabled="isDisabled(control)"
            @update:model-value="(value: boolean) => apply(control, value)"
          />

          <div v-else class="flex flex-wrap gap-1.5">
            <UButton
              v-for="step in control.steps"
              :key="step.value"
              :label="step.label"
              size="md"
              :color="asNumber(control) === step.value ? 'primary' : 'neutral'"
              :variant="asNumber(control) === step.value ? 'solid' : 'subtle'"
              :aria-pressed="asNumber(control) === step.value"
              :disabled="isDisabled(control)"
              @click="apply(control, step.value)"
            />
          </div>
        </UFormField>
      </div>
    </section>

    <details class="text-sm">
      <summary class="cursor-pointer text-muted">Technical details</summary>
      <pre class="mt-2 max-h-96 overflow-auto rounded bg-elevated p-3 text-sm">{{
        JSON.stringify({ photography: settings, device }, null, 2)
      }}</pre>
    </details>
  </div>
</template>
