import { isTauri } from "~/utils/saveFile";
import type { ControlAnswer, ControlRequest } from "~/utils/localControl";

/**
 * What only the desktop app can do, apart from talking to the camera. In a
 * browser `available` is false and nothing else may be called.
 */
export interface DesktopBridge {
  readonly available: boolean;
  /** Also moves a running server to another port. */
  controlStart(port: number): Promise<void>;
  controlStop(): Promise<void>;
  controlAnswer(id: number, answer: ControlAnswer): Promise<void>;
  onControlRequest(handler: (request: ControlRequest) => void): Promise<() => void>;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<T>(command, args);
}

const desktop: DesktopBridge = {
  get available() {
    return isTauri();
  },
  controlStart: (port) => call("luna_local_control_start", { port }),
  controlStop: () => call("luna_local_control_stop"),
  controlAnswer: (id, answer) => call("luna_local_control_answer", { id, answer }),
  async onControlRequest(handler) {
    const { listen } = await import("@tauri-apps/api/event");
    return await listen<ControlRequest>("luna://local-control", ({ payload }) => handler(payload));
  },
};

let current: DesktopBridge = desktop;

/** Used by tests, which have no desktop to talk to. */
export function setDesktopBridge(bridge: DesktopBridge): void {
  current = bridge;
}

export function resetDesktopBridge(): void {
  current = desktop;
}

export const getDesktopBridge = (): DesktopBridge => current;
