import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOCUS_MARK_MS } from "~/composables/useTapFocus";
import { encodeMessage, MSG } from "~/utils/lunaProto";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";
import { mountComposable } from "./harness";

const FRAME = { width: 1280, height: 720 };

function camera(accepted: string[]) {
  setCameraTransport(
    makeFakeTransport({
      command: vi.fn(async () =>
        encodeMessage(MSG.SetPhotographyOptionsResp, { success_types: accepted }),
      ),
    }),
  );
}

describe("useTapFocus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetCameraTransport();
    clearNuxtState(undefined, { reset: true });
  });

  it("marks the spot, then lets it fade", async () => {
    camera(["AF_TRIGGER_PARAMS"]);
    const { mark, focusAt } = await mountComposable(() => useTapFocus());
    const done = focusAt({ x: 0.5, y: 0.5 }, FRAME);
    expect(mark.value?.state).toBe("sending");
    await done;
    expect(mark.value?.state).toBe("sent");
    await vi.advanceTimersByTimeAsync(FOCUS_MARK_MS + 1);
    expect(mark.value).toBeNull();
  });

  it("says so when the camera does not take it", async () => {
    camera([]);
    const { mark, error, focusAt } = await mountComposable(() => useTapFocus());
    await focusAt({ x: 0.5, y: 0.5 }, FRAME);
    expect(mark.value?.state).toBe("failed");
    expect(error.value).toBeTruthy();
  });
});
