import { describe, expect, it } from "vitest";
import { DEFAULT_CAMERA_ADDRESS, parseCameraAddress } from "~/utils/cameraAddress";

const address = (input: string) => {
  const result = parseCameraAddress(input);
  return result.ok ? result.address : null;
};
const problem = (input: string) => {
  const result = parseCameraAddress(input);
  return result.ok ? null : result.message;
};

describe("parseCameraAddress", () => {
  it("goes back to the camera's usual address when left blank", () => {
    expect(address("   ")).toBe(DEFAULT_CAMERA_ADDRESS);
  });

  it("accepts an address pasted from a browser", () => {
    expect(address(" http://192.168.42.1/ ")).toBe("192.168.42.1");
    expect(address("Luna.Local")).toBe("luna.local");
  });

  it("refuses a port, a path and anything that is not an address", () => {
    expect(problem("192.168.42.1:8080")).toContain("port");
    expect(problem("192.168.42.1/DCIM")).toBeTruthy();
    expect(problem("192.168.42.999")).toBeTruthy();
    expect(problem("192.168.42")).toBeTruthy();
    expect(problem("my camera")).toBeTruthy();
    expect(problem("-luna")).toBeTruthy();
  });
});
