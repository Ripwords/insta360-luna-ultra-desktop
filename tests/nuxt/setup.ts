import { beforeEach } from "vitest";
import { effectScope } from "vue";

// Nuxt forgets the default of a state once nothing that asked for it is mounted,
// and clearing it then leaves undefined. The webcam's watchers outlive every
// component and still read the download queue, so its default is kept.
let kept = false;
beforeEach(() => {
  if (kept) return;
  kept = true;
  effectScope(true).run(() => useState("download-queue", () => []));
});
