import { vi } from "vitest";
import type { DesktopBridge } from "~/utils/desktop";
import type { ControlAnswer, ControlRequest } from "~/utils/localControl";

/** A desktop app that agrees to everything. Override what a test cares about. */
export function makeFakeDesktop(overrides: Partial<DesktopBridge> = {}) {
  let handler: ((request: ControlRequest) => void) | null = null;
  const answers = new Map<number, ControlAnswer>();
  const desktop: DesktopBridge = {
    available: true,
    controlStart: vi.fn(async () => {}),
    controlStop: vi.fn(async () => {}),
    controlAnswer: vi.fn(async (id: number, answer: ControlAnswer) => {
      answers.set(id, answer);
    }),
    onControlRequest: vi.fn(async (next: (request: ControlRequest) => void) => {
      handler = next;
      return () => {
        handler = null;
      };
    }),
    ...overrides,
  };
  let id = 0;
  return {
    desktop,
    listening: () => handler !== null,
    /** What a remote would get back for this action. */
    async ask(action: ControlRequest["action"]): Promise<ControlAnswer> {
      const mine = ++id;
      if (!handler) throw new Error("nobody is listening");
      handler({ id: mine, action });
      return await vi.waitFor(() => {
        const answer = answers.get(mine);
        if (!answer) throw new Error("no answer yet");
        return answer;
      });
    },
  };
}
