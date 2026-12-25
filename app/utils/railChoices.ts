/** One question with a few fixed answers, exactly one of which is in force. */
export interface RailChoice {
  /** The setting the camera reports the outcome under. */
  field: string;
  title: string;
  options: { value: string; label: string }[];
  /** What the camera says it is on. */
  current: string | undefined;
  choose: (value: string) => unknown;
  /** Why it cannot be changed right now, if it cannot. */
  locked?: string | null;
}

/** A choice the camera has no part in. */
export type MenuChoice = Omit<RailChoice, "field">;

/** What to say about the last choice made, when it is not simply in force. */
export function choiceNote(
  { title, options, current }: Pick<RailChoice, "title" | "options" | "current">,
  saving: boolean,
  verdict: "confirmed" | "differs" | "rejected" | null,
): { text: string; warn: boolean } | null {
  if (saving) return { text: `Changing ${title.toLowerCase()}…`, warn: false };
  const label = options.find(({ value }) => value === current)?.label;
  if (verdict === "differs")
    return { text: `Camera kept ${label ?? "another setting"}`, warn: true };
  if (verdict === "rejected") {
    const stays = label ? ` It stays on ${label}.` : "";
    return { text: `The camera refused that.${stays}`, warn: true };
  }
  return null;
}
