import type { WebcamStatus } from "#layer/types/media";
import type { CameraTransport } from "#layer/utils/transport";

const STREAMING: WebcamStatus = {
  state: "streaming",
  url: "http://127.0.0.1:49283/webcam.ts",
  codec: "H.265",
  width: 1280,
  height: 720,
  clients: 0,
  secondsSinceFrame: 0.1,
};

const OFF: WebcamStatus = {
  state: "off",
  url: null,
  codec: null,
  width: null,
  height: null,
  clients: 0,
  secondsSinceFrame: null,
};

/**
 * Starts off: the app adopts a stream the camera reports as already running,
 * which pauses the preview, so the demo would open without a picture.
 */
export function createMockWebcam(): Pick<
  CameraTransport,
  "webcamStart" | "webcamStop" | "webcamStatus"
> {
  let status = OFF;

  return {
    async webcamStart() {
      status = STREAMING;
      return status;
    },
    async webcamStop() {
      status = OFF;
    },
    async webcamStatus() {
      return status;
    },
  };
}
