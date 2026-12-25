import { describe, expect, it } from "vitest";
import { choiceNote, type RailChoice } from "~/utils/railChoices";

const choice: RailChoice = {
  field: "gimbal_options",
  title: "Gimbal mode",
  options: [
    { value: "2", label: "Follow" },
    { value: "1", label: "FPV" },
  ],
  current: "2",
  choose: () => {},
};

describe("choiceNote", () => {
  it("says what happened to a choice the camera did not simply take", () => {
    expect(choiceNote(choice, true, null)?.text).toBe("Changing gimbal mode…");
    expect(choiceNote(choice, false, "differs")?.text).toBe("Camera kept Follow");
    expect(choiceNote(choice, false, "rejected")?.text).toBe(
      "The camera refused that. It stays on Follow.",
    );
    expect(choiceNote(choice, false, "confirmed")).toBeNull();
    expect(choiceNote(choice, false, null)).toBeNull();
  });

  it("does not show a raw value it has no name for", () => {
    const odd = { ...choice, current: "7" };
    expect(choiceNote(odd, false, "differs")?.text).toBe("Camera kept another setting");
    expect(choiceNote(odd, false, "rejected")?.text).toBe("The camera refused that.");
  });
});
