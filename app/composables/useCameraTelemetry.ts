import { decodeCameraNotification } from "~/utils/cameraEvents";
import { cameraAlerts, readBattery, readStorage, startBlock } from "~/utils/cameraAlerts";
import type { ProtoObject } from "~/utils/lunaProto";

/** What the camera says about itself, rather than about the picture. */
export function useCameraTelemetry() {
  const { device } = useCameraSettings();
  const temperature = useState<number>("camera-temperature", () => 0);

  const storageState = computed(() => device.value.storage_state as ProtoObject | undefined);
  const battery = computed(() =>
    readBattery(device.value.battery_status as ProtoObject | undefined),
  );
  const storage = computed(() => readStorage(storageState.value));
  const health = computed(() => {
    const card = storageState.value?.card_state;
    return {
      temperature: temperature.value,
      card: typeof card === "string" ? card : null,
      battery: battery.value?.level ?? null,
      charging: battery.value?.charging ?? false,
    };
  });
  const alerts = computed(() => cameraAlerts(health.value));
  return { temperature, battery, storage, health, alerts };
}

/**
 * Keeps the settings state in step with what the camera announces. Mounted once,
 * in the app shell, so what is true on one page is true on all of them.
 */
export function useCameraTelemetryFeed() {
  const { isConnected } = useCamera();
  const { settings, device, mode, isSaving, readZoomAndMode } = useCameraSettings();
  const { pending: zooming } = useCameraZoom();
  const { temperature, health } = useCameraTelemetry();
  const captureBlock = useState<string | null>("camera-capture-block", () => null);

  const patchDevice = (field: string, patch: ProtoObject) => {
    const current = (device.value[field] as ProtoObject | undefined) ?? {};
    device.value = { ...device.value, [field]: { ...current, ...patch } };
  };

  useCameraEvents((event) => {
    if (event.kind !== "notification") return;
    const news = decodeCameraNotification(event.code, Uint8Array.from(event.body));
    switch (news?.type) {
      case "battery":
        return patchDevice("battery_status", news.status);
      case "card":
        return patchDevice("storage_state", { card_state: news.state });
      case "temperature":
        temperature.value = news.level;
        return;
      case "remaining":
        settings.value = { ...settings.value, remaining_time: news.seconds };
        return;
      case "options": {
        const { zoom_scale: zoom, ...rest } = news.options;
        const patch = { ...(news.functionMode === mode.value ? rest : {}) };
        // The camera has one zoom. On a mode change it announces the reset
        // under the mode it just left, so this one is not matched by mode.
        if (zoom !== undefined) patch.zoom_scale = zoom;
        delete patch.$unknown;
        // A write or a zoom gesture in progress knows better than an echo of
        // the value before it
        for (const field of Object.keys(patch)) if (isSaving(field)) delete patch[field];
        if (zooming.value !== null) delete patch.zoom_scale;
        // An announcement may carry only the gimbal option that changed
        if (patch.gimbal_options)
          patch.gimbal_options = {
            ...(settings.value.gimbal_options as ProtoObject | undefined),
            ...(patch.gimbal_options as ProtoObject),
          };
        settings.value = { ...settings.value, ...patch };
        return;
      }
      case "mode":
        void readZoomAndMode();
    }
  });

  watch(isConnected, (connected) => {
    if (!connected) temperature.value = 0;
  });
  watch(
    [isConnected, health],
    ([connected, now]) => {
      captureBlock.value = connected ? startBlock(now) : null;
    },
    { immediate: true },
  );
}
