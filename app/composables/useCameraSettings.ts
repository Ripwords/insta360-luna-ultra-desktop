import { MSG, decodeMessage, encodeMessage, isDefaultValue } from "~/utils/lunaProto";
import { WHITE_BALANCE_KELVIN } from "~/utils/cameraControls";
import { fieldLabel, messageFor, PHOTO_SIZE_IDS, shutterSeconds } from "~/utils/cameraLabels";
import { readTimelapseInterval } from "~/utils/lunaCapture";
import type { ProtoObject, ProtoValue } from "~/utils/lunaProto";
import {
  readDeviceOption,
  readDeviceOptions,
  readPhotographyOption,
  readPhotographyOptions,
  reading,
  writeDeviceOptions,
  writePhotographyOptions,
} from "~/utils/lunaSettings";

/**
 * What we actually know about a write, as opposed to what we hoped.
 * - `applied`   the camera read back the value we asked for
 * - `differs`   it read back something else, which is in `actual`
 * - `assumed`   it omitted the field, which proto3 does for defaults, so we
 *               cannot distinguish "applied the default" from "ignored us"
 * - `rejected`  it did not list the option type as accepted
 */
export type WriteOutcome = "applied" | "differs" | "assumed" | "rejected";

export interface WriteStatus {
  outcome: WriteOutcome;
  actual?: string;
  at: number;
}

/** Some settings read back their old value for seconds after being accepted. */
export const SETTLE_POLL_MS = 500;
export const SETTLE_LIMIT_MS = 5000;
/** Under half of the 0.1x steps the dial moves in. */
const ZOOM_TOLERANCE = 0.04;

/** The verdict as the controls show it. Null when there is nothing certain to say. */
export type Verdict = "confirmed" | "differs" | "rejected" | null;

interface Verify {
  option: string;
  field: string;
  /** Keep reading until the camera catches up, rather than believing the first answer. */
  settles?: boolean;
  /** What to show while the write is in flight, when that is more than the patch. */
  shown?: ProtoObject;
  /** The function mode this belongs to, when that was fixed before the call. */
  target?: string;
  /** Something that has to reach the camera before the write itself. */
  prepare?: () => Promise<void>;
}

/** Where a setting lives: the photography options of one function mode, or the device. */
interface Bank {
  key: string;
  message: string;
  values: Ref<ProtoObject>;
  write: (optionTypes: string[], patch: ProtoObject) => Promise<string[]>;
  read: (option: string) => Promise<ProtoObject | null>;
  /** Whether what is on screen is still this bank. */
  isShown: () => boolean;
}

/** Shaping the file being recorded, so these stay put while one is. */
const FORMAT_FIELDS = new Set([
  "record_resolution",
  "photo_resolution",
  "raw_capture_type",
  "live_photo",
  "color_mode",
  "pano_aspect",
  "photography_self_timer",
  "timelapse_duration",
  "timelapse_interval",
]);
export const locksDuringCapture = (field: string): boolean => FORMAT_FIELDS.has(field);

/**
 * Settings the camera may move by itself when another one changes. They are
 * read again after the write, so the screen follows the camera.
 */
const DEPENDENTS: Record<string, Record<string, string>> = {
  record_resolution: {
    color_mode: "COLOR_MODE",
    gamma_mode: "VIDEO_GAMMA_MODE",
    filter_intensity: "FILTER_INTENSITY",
  },
  photo_resolution: {
    exposure_mode: "EXPOSURE_MODE",
    still_exposure: "STILL_EXPOSURE_OPTIONS",
    raw_capture_type: "RAW_CAPTURE_TYPE",
    live_photo: "LIVE_PHOTO",
  },
  raw_capture_type: { photo_resolution: "PHOTO_RESOLUTION", live_photo: "LIVE_PHOTO" },
  live_photo: { photo_resolution: "PHOTO_RESOLUTION", raw_capture_type: "RAW_CAPTURE_TYPE" },
};

/**
 * The newest write per field. An older one still settling gives way to it, and
 * `base` is what the camera last confirmed, which is what a refusal goes back to.
 */
interface Turn {
  number: number;
  bank: string;
  base: ProtoValue | undefined;
}
const turns = new Map<string, Turn>();
let turnCount = 0;

interface Load {
  key: string;
  again: boolean;
  keepStatus: boolean;
  everything: boolean;
  done: Promise<void>;
}
/** One camera, so one read of it at a time, however many components ask. */
const reads = {
  running: null as Load | null,
  /** Goes up when a read that is under way no longer describes the camera. */
  generation: 0,
  /** Which session and mode the values on screen came from. */
  shown: "",
  zoom: null as { session: number; again: boolean; done: Promise<void> } | null,
};

/**
 * The bookkeeping every write shares, whichever command carries it: who owns
 * the field, whether it is still in the air, and how it ended.
 */
export function useFieldWrites() {
  const error = useState<string | null>("camera-settings-error", () => null);
  const status = useState<Record<string, WriteStatus>>("camera-settings-status", () => ({}));
  const pending = useState<Record<string, "writing" | "settling">>(
    "camera-settings-pending",
    () => ({}),
  );
  /** The field whose write is on its way to the camera, if any. */
  const saving = computed(
    () => Object.keys(pending.value).find((field) => pending.value[field] === "writing") ?? null,
  );
  const isSaving = (field: string): boolean => field in pending.value;

  function setPending(field: string, state: "writing" | "settling" | null) {
    const { [field]: _, ...rest } = pending.value;
    pending.value = state ? { ...rest, [field]: state } : rest;
  }
  function setStatus(field: string, next: Omit<WriteStatus, "at"> | null) {
    const { [field]: _, ...rest } = status.value;
    status.value = next ? { ...rest, [field]: { ...next, at: Date.now() } } : rest;
  }
  function verdict(field: string): Verdict {
    const outcome = status.value[field]?.outcome;
    if (isSaving(field) || !outcome || outcome === "assumed") return null;
    return outcome === "applied" ? "confirmed" : outcome;
  }

  return { error, status, pending, saving, isSaving, verdict, setPending, setStatus };
}

export function useCameraSettings() {
  const { isConnected } = useCamera();

  const { epoch, onSessionChange } = useCameraSession();
  const { locked, lockReason } = useCaptureState();
  const { error, status, pending, saving, isSaving, verdict, setPending, setStatus } =
    useFieldWrites();
  const { detect: detectLens } = useLens();

  const settings = useState<ProtoObject>("camera-settings", () => ({}));
  const device = useState<ProtoObject>("camera-device-options", () => ({}));
  const mode = useState<string>("camera-settings-mode", () => "FUNCTION_MODE_NORMAL_VIDEO");
  const loading = useState<boolean>("camera-settings-loading", () => false);
  /** The last read of the camera came back incomplete. */
  const loadFailed = useState<boolean>("camera-settings-load-failed", () => false);
  /** What the camera changed on its own after the last write, in words. */
  const adjusted = useState<string | null>("camera-settings-adjusted", () => null);
  const interval = useState<number | null>("timelapse-interval", () => null);

  onSessionChange("settings", () => {
    settings.value = {};
    device.value = {};
    interval.value = null;
    status.value = {};
    error.value = null;
    adjusted.value = null;
    loadFailed.value = false;
    loading.value = false;
    pending.value = {};
    turns.clear();
    reads.running = null;
    reads.zoom = null;
    reads.shown = "";
  });

  const shownKey = () => `${epoch.value} ${mode.value}`;

  /**
   * Nested writes like exposure_manual compare as "[object Object]" under
   * String(), which would call every one of them a match. Compare the fields
   * we actually asked for instead, ignoring extras the camera adds.
   */
  const matches = (
    message: string,
    field: string,
    requested: ProtoValue,
    actual: ProtoValue,
  ): boolean => {
    if (typeof requested === "object" && requested !== null && !Array.isArray(requested)) {
      if (typeof actual !== "object" || actual === null || Array.isArray(actual)) return false;
      const observed = actual as Record<string, ProtoValue | undefined>;
      // What the camera would send back for the same message: zeros left out
      const sent = decodeMessage(message, encodeMessage(message, { [field]: requested }))[field] as
        | Record<string, ProtoValue | undefined>
        | undefined;
      return Object.entries(requested).every(([key, value]) =>
        observed[key] === undefined
          ? value === undefined || sent?.[key] === undefined
          : String(observed[key]) === String(value),
      );
    }
    if (field === "zoom_scale")
      return Math.abs(Number(requested) - Number(actual)) < ZOOM_TOLERANCE;
    return String(requested) === String(actual);
  };

  const describe = (value: ProtoValue): string =>
    typeof value === "object" && value !== null ? JSON.stringify(value) : String(value);

  /**
   * Read everything from the camera.
   *
   * A read is only good for the session and the mode it was asked in, and the
   * camera answers one request at a time. So a second call for the same thing
   * queues one more read after this one, and a read that has gone out of date
   * stops asking and is thrown away. `join` is for the watchers, which only need
   * a read to be under way.
   *
   * `keepStatus` is for reloads that follow a write we just reported on: the
   * verdict is the only feedback the user gets that the write landed, and
   * throwing it away a moment later reads as the write having been forgotten.
   */
  function load(
    options: { keepStatus?: boolean; everything?: boolean; join?: boolean } = {},
  ): Promise<void> {
    if (!isConnected.value) return Promise.resolve();
    const { keepStatus = false, everything = false, join = false } = options;
    const key = `${shownKey()} ${reads.generation}`;
    const running = reads.running;
    if (running?.key === key) {
      if (join) return running.done;
      running.again = true;
      running.keepStatus &&= keepStatus;
      running.everything ||= everything;
      return running.done;
    }
    const next: Load = { key, again: false, keepStatus, everything, done: Promise.resolve() };
    reads.running = next;
    next.done = readAll(next);
    return next.done;
  }

  async function readAll(run: Load) {
    const session = epoch.value;
    const target = mode.value;
    const outdated = () => reads.running !== run || run.key !== `${shownKey()} ${reads.generation}`;
    loading.value = true;
    if (reads.shown !== shownKey()) {
      // These belong to another mode, and would pass for this one's
      settings.value = {};
      if (!run.keepStatus) status.value = {};
    }
    try {
      do {
        run.again = false;
        const since = turnCount;
        const [photography, options] = await Promise.all([
          readPhotographyOptions(target, outdated),
          readDeviceOptions(outdated),
        ]);
        if (outdated()) return;
        if (run.everything) {
          interval.value = await readTimelapseInterval().catch(() => null);
          await detectLens();
          if (outdated()) return;
        }

        loadFailed.value = !photography.answered || photography.failed + options.failed > 0;
        if (!run.keepStatus) error.value = null;
        if (photography.answered) {
          settings.value = keepOwnWrites(photography.options, settings, target, since);
          reads.shown = shownKey();
        }
        if (options.answered) device.value = keepOwnWrites(options.options, device, "", since);
        // A fresh read supersedes any per-field verdict from earlier writes
        if (!run.keepStatus) {
          status.value = Object.fromEntries(
            Object.entries(status.value).filter(([field]) => isSaving(field)),
          );
        }
      } while (run.again);
    } finally {
      if (reads.running === run && epoch.value === session) {
        reads.running = null;
        loading.value = false;
      }
    }
  }

  /** A value written while the read was under way is newer than what it brought. */
  function keepOwnWrites(
    read: ProtoObject,
    current: Ref<ProtoObject>,
    bank: string,
    since: number,
  ): ProtoObject {
    const next = { ...read };
    for (const [field, turn] of turns) {
      if (turn.bank !== bank || (turn.number <= since && !isSaving(field))) continue;
      next[field] = current.value[field];
    }
    return next;
  }

  /** Reads under way were asked before something that changes their answer. */
  function dropReads() {
    reads.generation += 1;
  }

  /** The settings, the timelapse interval and the lens, for a refresh button. */
  const reload = () => load({ everything: true });

  const photographyBank = (target: string): Bank => ({
    key: target,
    message: MSG.PhotographyOptions,
    values: settings,
    write: (optionTypes, patch) => writePhotographyOptions(target, optionTypes, patch),
    read: (option) => readPhotographyOption(target, option),
    isShown: () => mode.value === target,
  });
  const deviceBank: Bank = {
    key: "",
    message: MSG.Options,
    values: device,
    write: writeDeviceOptions,
    read: readDeviceOption,
    isShown: () => true,
  };

  /**
   * Write a patch of one or more option types, then read the primary field
   * straight back and compare.
   *
   * The write response only proves the camera parsed the request. Several
   * settings produce no visible change in the preview, so the read-back is
   * the only honest evidence that anything happened — and when it disagrees,
   * the camera's own value wins and is shown. Some settings need companion
   * fields written in the same request (see setWhiteBalance/setFilter),
   * which is why this takes a list of option types and a whole patch; the
   * verdict tracks the `verify` field the user actually chose.
   */
  async function writeAndVerify(
    bank: Bank,
    optionTypes: string[],
    patch: ProtoObject,
    verify: Verify,
  ) {
    const { option, field, settles = false, shown = patch, prepare } = verify;
    const session = epoch.value;
    if (locked.value && locksDuringCapture(field)) {
      error.value = `${lockReason.value} ${fieldLabel(field)} cannot change until then.`;
      return;
    }

    const number = ++turnCount;
    const fields = bank.isShown() ? Object.keys(shown) : [];
    for (const name of fields) {
      const last = turns.get(name);
      const base = last?.bank === bank.key && isSaving(name) ? last.base : bank.values.value[name];
      turns.set(name, { number, bank: bank.key, base });
      setPending(name, "writing");
      setStatus(name, null);
    }
    if (fields.length) bank.values.value = { ...bank.values.value, ...shown };
    error.value = null;
    adjusted.value = null;

    const current = () => epoch.value === session;
    const owns = (name: string) =>
      current() && bank.isShown() && turns.get(name)?.number === number;
    const refuse = (message: string) => {
      const restored: ProtoObject = {};
      for (const name of fields) if (owns(name)) restored[name] = turns.get(name)!.base;
      if (fields.length) bank.values.value = { ...bank.values.value, ...restored };
      if (!owns(field)) return;
      setStatus(field, { outcome: "rejected" });
      error.value = message;
    };

    const attempt = async () => {
      try {
        await prepare?.();
        const accepted = await bank.write(optionTypes, patch);
        if (!current()) return;
        if (!accepted.includes(option)) return refuse(messageFor(field, "rejected"));

        const landed = (value: ProtoValue | undefined) =>
          value === undefined
            ? isDefaultValue(bank.message, field, patch[field]!)
            : matches(bank.message, field, patch[field]!, value);

        let answer = await bank.read(option);
        const deadline = Date.now() + SETTLE_LIMIT_MS;
        while (settles && !(answer && landed(answer[field])) && Date.now() < deadline) {
          if (owns(field)) for (const name of fields) if (owns(name)) setPending(name, "settling");
          await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
          if (!owns(field) || !isConnected.value) return;
          answer = await bank.read(option);
        }
        if (!current()) return;
        const actual = answer?.[field];
        if (!owns(field)) {
          // Overtaken, but this is still the last thing the camera confirmed
          const turn = turns.get(field);
          if (turn?.bank === bank.key && isSaving(field) && actual !== undefined)
            turn.base = actual;
          return;
        }
        if (actual === undefined) {
          // proto3 omits defaults on read-back. If we asked for the default and
          // the camera answered without the field, that is exactly what a
          // successful write looks like. An empty reply answers nothing, and a
          // non-default that comes back missing is genuinely ambiguous.
          setStatus(field, { outcome: answer && landed(actual) ? "applied" : "assumed" });
          return;
        }
        bank.values.value = { ...bank.values.value, [field]: actual };
        setStatus(
          field,
          landed(actual)
            ? { outcome: "applied" }
            : { outcome: "differs", actual: describe(actual) },
        );
      } catch {
        if (current()) refuse(messageFor(field, "rejected"));
      } finally {
        for (const name of fields) {
          if (current() && turns.get(name)?.number === number) setPending(name, null);
        }
      }
    };
    await attempt();
    if (bank !== deviceBank && owns(field)) await followUp(bank, field);
  }

  /** Read back what a write may have moved besides the setting it was for. */
  async function followUp(bank: Bank, field: string) {
    // Zoom is also written blind while a gesture runs, so a refused commit
    // leaves the camera somewhere this app has not been told about
    const refusedZoom = field === "zoom_scale" && verdict(field) === "rejected";
    const dependents = refusedZoom ? { zoom_scale: "ZOOM_SCALE" } : DEPENDENTS[field];
    if (!dependents || (verdict(field) === "rejected" && !refusedZoom)) return;
    const session = epoch.value;
    const since = turnCount;
    const before = settings.value;
    const patch: ProtoObject = {};
    const answered: string[] = [];
    for (const [name, option] of Object.entries(dependents)) {
      const answer = await bank.read(option).catch(() => null);
      if (epoch.value !== session || !bank.isShown()) return;
      if (!answer || (turns.get(name)?.number ?? 0) > since) continue;
      patch[name] = answer[name];
      answered.push(option);
    }
    const $supported = [
      ...((settings.value.$supported as string[] | undefined) ?? []),
      ...answered,
    ];
    settings.value = { ...settings.value, ...patch, $supported };
    const moved = Object.keys(patch).filter((name) => {
      const was = reading(before, name);
      return was !== null && describe(was) !== describe(reading(settings.value, name) ?? "");
    });
    for (const name of moved) if (name !== field) setStatus(name, null);
    if (moved.length && !refusedZoom) {
      adjusted.value = `The camera also changed ${moved.map(fieldLabel).join(" and ")}.`;
    }
  }

  const write = (optionTypes: string[], patch: ProtoObject, verify: Verify) =>
    writeAndVerify(photographyBank(verify.target ?? mode.value), optionTypes, patch, verify);

  const update = (optionType: string, field: string, value: ProtoValue) =>
    write([optionType], { [field]: value }, { option: optionType, field });

  /**
   * White balance is two rival fields: the preset enum and a free-Kelvin value
   * the camera only honours when the preset is non-auto. Written apart they
   * contradict and the camera falls back to auto, so send the matched pair.
   */
  const setWhiteBalance = (preset: string) =>
    write(
      ["WHITE_BALANCE", "WHITE_BALANCE_VALUE"],
      { white_balance: preset, white_balance_value: WHITE_BALANCE_KELVIN[preset] ?? 0 },
      { option: "WHITE_BALANCE", field: "white_balance" },
    );

  /**
   * The camera's white-balance dial is free Kelvin — Auto plus 2000–10000K in
   * 2000K steps — carried by `white_balance_value`, which the camera only
   * honours when the preset isn't auto. So pair them: 0 → auto, otherwise a
   * non-auto preset flag plus the chosen Kelvin.
   */
  const setWhiteBalanceKelvin = (kelvin: number) =>
    write(
      ["WHITE_BALANCE", "WHITE_BALANCE_VALUE"],
      kelvin === 0
        ? { white_balance: "WB_AUTO", white_balance_value: 0 }
        : { white_balance: "WB_5000K", white_balance_value: kelvin },
      { option: "WHITE_BALANCE_VALUE", field: "white_balance_value", settles: true },
    );

  /** Whether exposure follows the whole frame or the faces in it. */
  const setMetering = (metering: string) =>
    write(
      ["METERING_ENABLE"],
      { metering_mode: metering },
      { option: "METERING_ENABLE", field: "metering_mode", settles: true },
    );

  /** Gimbal options are written one at a time; the camera keeps the others. */
  const setGimbalOption = (patch: { gimbal_mode?: number; gimbal_follow_speed?: number }) =>
    write(
      ["GIMBAL_OPTIONS"],
      { gimbal_options: patch },
      {
        option: "GIMBAL_OPTIONS",
        field: "gimbal_options",
        shown: {
          gimbal_options: {
            ...(settings.value.gimbal_options as ProtoObject | undefined),
            ...patch,
          },
        },
      },
    );

  const isPhotoBank = computed(() => mode.value === "FUNCTION_MODE_NORMAL_IMAGE");

  /** Photos and video keep their exposure apart. Both are written, one is live. */
  const exposureField = computed(() => (isPhotoBank.value ? "still_exposure" : "video_exposure"));

  /** Photos carry EV together with the HDR type, as the official app writes it. */
  const setExposureBias = (bias: number) =>
    isPhotoBank.value
      ? write(
          ["EXPOSURE_BIAS", "PHOTO_HDR_TYPE"],
          { exposure_bias: bias, photo_hdr_type: 1 },
          { option: "EXPOSURE_BIAS", field: "exposure_bias" },
        )
      : update("EXPOSURE_BIAS", "exposure_bias", bias);

  /** The high-resolution size also puts exposure back on automatic. */
  const setPhotoSize = (size: string) => {
    const auto: ProtoObject = { program: "PHOTO_AUTO" };
    const verify = { option: "PHOTO_RESOLUTION", field: "photo_resolution" };
    if (size === "PHOTO_UHD_4_3") {
      return write(
        ["PHOTO_RESOLUTION", "STILL_EXPOSURE_OPTIONS", "VIDEO_EXPOSURE_OPTIONS"],
        { photo_resolution: size, still_exposure: auto, video_exposure: auto },
        verify,
      );
    }
    return write(
      ["PHOTO_RESOLUTION", "PHOTO_SIZE_ID"],
      { photo_resolution: size, photo_size_id: PHOTO_SIZE_IDS[size] ?? 0 },
      verify,
    );
  };

  /** Live Photo is 2 when on and 1 when off. */
  const setLivePhoto = (on: boolean) => update("LIVE_PHOTO", "live_photo", { state: on ? 2 : 1 });

  /**
   * Follow a mode change made on the camera itself. Zoom comes along because
   * the camera puts it back to 1x on every change of mode.
   */
  function readZoomAndMode(): Promise<void> {
    if (!isConnected.value) return Promise.resolve();
    const session = epoch.value;
    if (reads.zoom?.session === session) {
      reads.zoom.again = true;
      return reads.zoom.done;
    }
    const run = { session, again: false, done: Promise.resolve() };
    reads.zoom = run;
    run.done = (async () => {
      do {
        run.again = false;
        await reads.running?.done;
        await readZoomAndModeOnce(session).catch(() => {
          // The next announcement, or the next full read, catches up
        });
      } while (run.again && epoch.value === session);
      if (reads.zoom === run) reads.zoom = null;
    })();
    return run.done;
  }

  async function readZoomAndModeOnce(session: number) {
    const video = await readDeviceOption("VIDEO_SUB_MODE");
    const photo = await readDeviceOption("PHOTO_SUB_MODE");
    if (epoch.value !== session) return;
    if (video && photo) {
      device.value = {
        ...device.value,
        video_sub_mode: video.video_sub_mode,
        photo_sub_mode: photo.photo_sub_mode,
      };
    }
    await nextTick();
    const target = mode.value;
    const since = turnCount;
    const zoom = (await readPhotographyOption(target, "ZOOM_SCALE"))?.zoom_scale;
    if (epoch.value !== session || mode.value !== target || zoom === undefined) return;
    if ((turns.get("zoom_scale")?.number ?? 0) > since) return;
    settings.value = { ...settings.value, zoom_scale: zoom };
  }

  /**
   * Color mode (Standard / i-Log / Dolby Vision). Sent on its own: toggling the
   * mode on the camera and diffing every candidate field showed `color_mode`
   * moving and nothing else — `gamma_mode` in particular stayed put, so the
   * earlier attempt to pair the two was pairing it with a bystander.
   *
   * The camera mirrors this field across all four function modes at once, so
   * writing it for the current mode is enough to set it everywhere.
   */
  async function setColorMode(colorMode: string) {
    await write(
      ["COLOR_MODE"],
      { color_mode: colorMode },
      { option: "COLOR_MODE", field: "color_mode" },
    );
    // Changing the colour mode makes the camera rewrite OTHER settings —
    // `sharpness` was measured moving 1 -> 2 -> 1 across an i-Log -> Standard ->
    // i-Log round trip, and Dolby Vision clears the filter outright. Re-reading
    // only COLOR_MODE would leave the panel showing values the camera has
    // already discarded, so read everything back. The verdict survives, since
    // it is the only evidence the user has that the write landed.
    if (verdict("color_mode") === "rejected") return;
    await load({ keepStatus: true });
  }

  /**
   * Zoom while the dial is moving: write and move on, no read-back.
   *
   * Every other setting is picked once, so writeAndVerify's write-then-read is
   * cheap. A drag emits values continuously, and two round-trips per frame would
   * queue up behind the finger and arrive late. So the drag writes blind and
   * `setZoom` does one verified write when it ends — the verdict then reflects
   * where the dial was let go, which is the only value the user chose.
   *
   * A dropped write mid-drag is not worth surfacing: the next one supersedes it,
   * and an error banner that flickers during a gesture is noise, not news.
   *
   * `settings` keeps the last zoom the camera confirmed. What the gesture is
   * asking for is on show in useCameraZoom, and only there.
   */
  async function nudgeZoom(scale: number) {
    try {
      await writePhotographyOptions(mode.value, ["ZOOM_SCALE"], { zoom_scale: scale });
    } catch {
      // Superseded by the next frame, or by setZoom when the drag ends
    }
  }

  /** Commit a zoom, verified. The lens travels there, so the first reads are on the way. */
  const setZoom = (scale: number) =>
    write(
      ["ZOOM_SCALE"],
      { zoom_scale: scale },
      { option: "ZOOM_SCALE", field: "zoom_scale", settles: true },
    );

  /**
   * A filter write carries the current colour mode with it, unchanged.
   *
   * On its own, `gamma_mode` is accepted and stored but not applied while the
   * camera is in i-Log: the picture does not change until the colour mode is
   * switched and back, at which point the filter appears. Changing the filter on
   * the camera's own screen applies it immediately, so this is our request being
   * short of something, not a firmware limitation.
   *
   * Re-asserting `color_mode` in the same request is what the manual workaround
   * does — it makes the camera rebuild its colour pipeline, and the filter comes
   * with it. This is the same shape as white balance, which also reconciles
   * itself away unless its companion field arrives in the same write.
   *
   * The pairing is deliberately ONE-WAY. `setColorMode` must keep sending
   * `color_mode` alone: an earlier version bundled `gamma_mode` into it and the
   * colour mode stopped taking. Filter carries colour; colour does not carry
   * filter.
   */
  function withColorMode(optionTypes: string[], patch: ProtoObject): [string[], ProtoObject] {
    const colorMode = settings.value.color_mode;
    // Before the first read there is no colour mode to re-assert, and inventing
    // one would write a mode the user never chose.
    if (colorMode === undefined) return [optionTypes, patch];
    return [[...optionTypes, "COLOR_MODE"], { ...patch, color_mode: String(colorMode) }];
  }

  const setFilter = (filter: string) =>
    write(...withColorMode(["VIDEO_GAMMA_MODE"], { gamma_mode: filter }), {
      option: "VIDEO_GAMMA_MODE",
      field: "gamma_mode",
    });

  /** Strength rides the same pipeline, so it needs the same companion. */
  const setFilterIntensity = (intensity: string) =>
    write(...withColorMode(["FILTER_INTENSITY"], { filter_intensity: intensity }), {
      option: "FILTER_INTENSITY",
      field: "filter_intensity",
    });

  /** The same write-then-verify cycle, for options that live on the device. */
  const updateDevice = (optionType: string, field: string, value: ProtoValue) =>
    writeAndVerify(deviceBank, [optionType], { [field]: value }, { option: optionType, field });

  /**
   * Drive exposure from the ISO and shutter wheels. Confirmed on-device: the
   * camera's real lever is the per-channel `video_exposure`/`still_exposure`
   * (ExposureOptions { program, iso, shutter_speed in seconds }), not the legacy
   * exposure_manual (which is accepted but reverts).
   *
   * Which wheels are on "Auto" (iso 0, SPEED_AUTO → 0 seconds) picks the program
   * like a PASM dial: both set → MANUAL, ISO auto → SHUTTER_PRIORITY, shutter
   * auto → ISO_PRIORITY, both auto → AUTO. Computing this is what lets a wheel go
   * *back* to Auto — we used to always force MANUAL, so Auto never took.
   */
  async function setExposure(patch: { iso?: number; shutter_speed?: string }) {
    const target = mode.value;
    const field = exposureField.value;
    const option = field === "still_exposure" ? "STILL_EXPOSURE_OPTIONS" : "VIDEO_EXPOSURE_OPTIONS";
    const current = (settings.value[field] as ProtoObject | undefined) ?? {};
    const iso = patch.iso ?? Number(current.iso ?? 0);
    const shutterSecs =
      patch.shutter_speed !== undefined
        ? shutterSeconds(patch.shutter_speed)
        : Number(current.shutter_speed ?? 0);

    const isoAuto = !iso;
    const shutterAuto = !shutterSecs;
    const program =
      isoAuto && shutterAuto
        ? "AUTO"
        : isoAuto
          ? "SHUTTER_PRIORITY"
          : shutterAuto
            ? "ISO_PRIORITY"
            : "MANUAL";

    const exposureMode = program === "MANUAL" ? "EXP_MODE_MANUAL" : "EXP_MODE_AUTO";
    const prepare =
      reading(settings.value, "exposure_mode") === exposureMode
        ? undefined
        : () =>
            write(
              ["EXPOSURE_MODE"],
              { exposure_mode: exposureMode },
              { option: "EXPOSURE_MODE", field: "exposure_mode", target },
            );

    const exposure: ProtoObject = { program, iso, shutter_speed: shutterSecs };
    await write(
      ["VIDEO_EXPOSURE_OPTIONS", "STILL_EXPOSURE_OPTIONS"],
      { video_exposure: exposure, still_exposure: exposure },
      { option, field, target, prepare },
    );
  }

  watch(mode, () => void load({ join: true }));

  /**
   * `immediate` matters: you connect on the home page and then navigate here, so
   * by the time this composable initialises `isConnected` is already true and a
   * plain watcher never fires. Settings then stay empty until something writes,
   * which is why the colour mode read "—" until it was set by hand — every other
   * control has a falsy-friendly default ("Auto", "Off") and so looked fine
   * while holding nothing. The live view and capture-status watchers were always
   * immediate; this one being the odd one out is what hid it.
   */
  watch(
    isConnected,
    (connected) => {
      if (connected) void load({ join: true, keepStatus: true });
    },
    { immediate: true },
  );

  return {
    settings,
    device,
    mode,
    loading,
    loadFailed,
    saving,
    isSaving,
    verdict,
    error,
    status,
    adjusted,
    load,
    reload,
    dropReads,
    update,
    updateDevice,
    setExposure,
    setWhiteBalance,
    setWhiteBalanceKelvin,
    setColorMode,
    setFilter,
    setFilterIntensity,
    exposureField,
    setMetering,
    setGimbalOption,
    setExposureBias,
    setPhotoSize,
    setLivePhoto,
    readZoomAndMode,
    nudgeZoom,
    setZoom,
  };
}
