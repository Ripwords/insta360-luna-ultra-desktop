/** Where the camera is on its own Wi-Fi network. */
export const DEFAULT_CAMERA_ADDRESS = "192.168.42.1";

export type AddressResult = { ok: true; address: string } | { ok: false; message: string };

const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function isHost(text: string): boolean {
  const parts = text.split(".");
  // All digits means an IP address, and a mistyped one must not pass as a name
  if (parts.every((part) => /^\d+$/.test(part)))
    return parts.length === 4 && parts.every((part) => part.length <= 3 && Number(part) <= 255);
  return parts.every((part) => LABEL.test(part));
}

/**
 * What the user typed, as an address the camera connection can use. The app
 * always talks to the camera on fixed ports, so a port here would only make
 * every connection fail.
 */
export function parseCameraAddress(input: string): AddressResult {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (!text) return { ok: true, address: DEFAULT_CAMERA_ADDRESS };
  if (/^[^/:]+:\d+$/.test(text))
    return { ok: false, message: "Leave out the port, the part after the colon." };
  if (!isHost(text))
    return {
      ok: false,
      message: `Enter an address like ${DEFAULT_CAMERA_ADDRESS}, with nothing after it.`,
    };
  return { ok: true, address: text };
}
