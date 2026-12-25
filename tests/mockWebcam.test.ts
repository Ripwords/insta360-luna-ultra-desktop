import { describe, expect, it } from "vitest";
import { createMockWebcam } from "../docs/site/app/mocks/mockWebcam";

describe("the demo's simulated webcam mode", () => {
  it("is off until it is switched on, and off again afterwards", async () => {
    const webcam = createMockWebcam();
    expect((await webcam.webcamStatus()).state).toBe("off");

    expect((await webcam.webcamStart()).state).toBe("streaming");
    expect((await webcam.webcamStatus()).state).toBe("streaming");

    await webcam.webcamStop();
    expect(await webcam.webcamStatus()).toMatchObject({ state: "off", url: null });
  });
});
