import { createSharedComposable, useLocalStorage } from "@vueuse/core";

/**
 * Whether someone has focused with the right button before. Nothing on screen
 * gives that gesture away, so the page says it until it has been used once.
 */
export const useFocusLearned = createSharedComposable(() =>
  useLocalStorage("luna-focus-learned", false),
);
