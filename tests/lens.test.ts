import { describe, expect, it } from "vitest";
import { lensInfo, lensScale, lensSummary } from "~/utils/lens";
import { decodeMessage, enumNames, MSG } from "~/utils/lunaProto";
import { zoomMarksFor } from "~/utils/cameraLabels";

describe("lens accessories", () => {
  it("reads the accessory from device option 169", () => {
    // tag 169/2 = ca 0a, then { 1: 13 }
    const options = decodeMessage(MSG.Options, new Uint8Array([0xca, 0x0a, 2, 8, 13]));
    expect(options.lens_accessories_info).toEqual({ lens_accessories_type: "LENS_TELEPHOTO_50MM" });
  });

  it("has a label for every accessory in the schema", () => {
    for (const name of enumNames("insta360.messages.LensAccessoriesType")) {
      expect(lensInfo(name), name).not.toBeNull();
    }
  });

  it("does not guess at a number it has no name for", () => {
    expect(lensInfo("99")).toBeNull();
    expect(lensInfo(null)).toBeNull();
  });
});

describe("lensScale", () => {
  it("follows the detected lens on auto", () => {
    expect(lensScale("auto", "LENS_TELEPHOTO_50MM")).toBe(1.5);
    expect(lensScale("auto", "LENS_TELEPHOTO_85MM")).toBe(1.5);
    expect(lensScale("auto", "LENS_ND16")).toBe(1);
    expect(lensScale("auto", null)).toBe(1);
  });

  it("lets a manual choice win over detection", () => {
    expect(lensScale("tele", "LENS_STANDARD")).toBe(1.5);
    expect(lensScale("none", "LENS_TELEPHOTO_50MM")).toBe(1);
  });
});

describe("lensSummary", () => {
  it("says whether the lens was detected or chosen", () => {
    expect(lensSummary("auto", "LENS_TELEPHOTO_50MM")).toBe(
      "Telephoto lens 50 mm, detected by the camera",
    );
    expect(lensSummary("tele", "LENS_STANDARD")).toBe("Telephoto converter, chosen by hand");
    expect(lensSummary("none", null)).toBe("No converter, chosen by hand");
    expect(lensSummary("auto", null)).toBe("None detected by the camera");
    expect(lensSummary("auto", "LENS_UNKNOWN")).toBe("None detected by the camera");
  });
});

describe("zoomMarksFor", () => {
  it("keeps the usual stops without a converter", () => {
    expect(zoomMarksFor(1).map((m) => m.label)).toEqual(["1", "2", "3", "6", "15"]);
  });

  it("labels the converter's stops while sending what the camera expects", () => {
    expect(zoomMarksFor(1.5)).toEqual([
      { zoom: 3, label: "4.5" },
      { zoom: 6, label: "9" },
      { zoom: 9, label: "13.5" },
      { zoom: 12, label: "18" },
      { zoom: 15, label: "22.5" },
    ]);
  });
});
