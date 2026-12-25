import { describe, expect, it } from "vitest";
import { cameraAlerts, readBattery, readStorage, startBlock } from "~/utils/cameraAlerts";

const fine = { temperature: 0, card: "STOR_CS_PASS", battery: 80, charging: false };
const texts = (state: Partial<typeof fine>) =>
  cameraAlerts({ ...fine, ...state }).map((alert) => alert.text);

describe("cameraAlerts", () => {
  it("has nothing to say about a healthy camera", () => {
    expect(texts({})).toEqual([]);
  });

  it("puts the shutdown before the card and the card before the battery", () => {
    const alerts = cameraAlerts({ ...fine, temperature: 4, card: "STOR_CS_NOSPACE", battery: 0 });
    expect(alerts.map((alert) => alert.text)).toEqual([
      "Too hot, the camera is shutting down",
      "Storage is full",
      "Battery at 0%",
    ]);
    expect(alerts.every((alert) => alert.urgent)).toBe(true);
  });

  it("puts a warm camera behind an urgent card problem", () => {
    const alerts = cameraAlerts({ ...fine, temperature: 2, card: "STOR_CS_WPCARD" });
    expect(alerts.map((alert) => alert.urgent)).toEqual([true, false]);
  });

  it("treats a missing card as normal, because the camera has built-in storage", () => {
    expect(texts({ card: "STOR_CS_NOCARD" })).toEqual([]);
  });

  it("does not worry about a low battery that is charging", () => {
    expect(texts({ battery: 5 })).toEqual(["Battery at 5%"]);
    expect(texts({ battery: 5, charging: true })).toEqual([]);
  });
});

describe("startBlock", () => {
  it("blocks only for heat, because a card problem may leave the built-in storage", () => {
    expect(startBlock(fine)).toBeNull();
    expect(startBlock({ ...fine, temperature: 4 })).toContain("hot");
    expect(startBlock({ ...fine, card: "STOR_CS_NOSPACE" })).toBeNull();
    expect(startBlock({ ...fine, card: "STOR_CS_NOCARD" })).toBeNull();
    expect(startBlock({ ...fine, card: "STOR_CS_OTHER_ERROR" })).toBeNull();
    expect(startBlock({ ...fine, temperature: 3, battery: 1 })).toBeNull();
  });
});

describe("reading what the camera leaves out", () => {
  it("takes a missing level in a real battery report for zero", () => {
    expect(readBattery(undefined)).toBeNull();
    expect(readBattery({})).toBeNull();
    expect(readBattery({ battery_scale: 100 })).toEqual({ level: 0, charging: false });
    expect(readBattery({ battery_level: 42, power_type: "ADAPTER" })).toEqual({
      level: 42,
      charging: true,
    });
  });

  it("takes missing free space for zero only when the card's size is known", () => {
    expect(readStorage({ card_state: "STOR_CS_NOSPACE" })).toBeNull();
    expect(readStorage({ total_space: 64e9 })).toEqual({ free: 0, total: 64e9 });
    expect(readStorage({ free_space: 5e9 })).toEqual({ free: 5e9, total: null });
  });
});
