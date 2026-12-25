import { getDesktopBridge } from "~/utils/desktop";
import { errorMessage } from "~/utils/errorMessage";
import {
  CONTROL_PORT_MAX,
  CONTROL_PORT_MIN,
  controlAddresses,
  type ControlSettings,
  isControlPort,
  mcpAddress,
  mcpConfig,
  parseControlSettings,
} from "~/utils/localControl";

const STORAGE_KEY = "local-control";

const stored = (): ControlSettings =>
  parseControlSettings(import.meta.client ? localStorage.getItem(STORAGE_KEY) : null);

/** Changes run one after another, or a quick off and on could end the wrong way round. */
let queue: Promise<void> = Promise.resolve();

/** The switch and port of the local control server. The desktop app runs the server itself. */
export function useLocalControl() {
  const settings = useState<ControlSettings>("local-control-settings", stored);
  /** The port it answers on now, or null while it does not run. */
  const runningPort = useState<number | null>("local-control-port", () => null);
  const busy = useState<boolean>("local-control-busy", () => false);
  const error = useState<string | null>("local-control-error", () => null);

  /** What to paste into another app, or null while nothing is listening. */
  const connection = computed(() => {
    const port = runningPort.value;
    if (port === null) return null;
    return {
      mcpUrl: mcpAddress(port),
      mcpConfig: mcpConfig(port),
      addresses: controlAddresses(port),
    };
  });

  async function converge() {
    const { enabled, port } = settings.value;
    busy.value = true;
    error.value = null;
    try {
      if (enabled) await getDesktopBridge().controlStart(port);
      else await getDesktopBridge().controlStop();
      runningPort.value = enabled ? port : null;
    } catch (cause) {
      error.value = errorMessage(cause, "Local control could not be changed");
    } finally {
      busy.value = false;
    }
  }

  /** Make the server match the settings. */
  function apply(): Promise<void> {
    queue = queue.then(converge);
    return queue;
  }

  function change(patch: Partial<ControlSettings>): Promise<void> {
    settings.value = { ...settings.value, ...patch };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings.value));
    return apply();
  }

  function setPort(port: number): Promise<void> {
    if (!isControlPort(port)) {
      error.value = `Choose a port from ${CONTROL_PORT_MIN} to ${CONTROL_PORT_MAX}.`;
      return Promise.resolve();
    }
    if (port === settings.value.port && !error.value) return Promise.resolve();
    return change({ port });
  }

  return {
    available: getDesktopBridge().available,
    enabled: computed(() => settings.value.enabled),
    port: computed(() => settings.value.port),
    runningPort,
    connection,
    busy,
    error,
    setEnabled: (on: boolean) => change({ enabled: on }),
    setPort,
    apply,
  };
}
