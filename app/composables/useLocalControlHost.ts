import type { EffectScope } from "vue";
import { getDesktopBridge } from "~/utils/desktop";
import { errorMessage } from "~/utils/errorMessage";
import { type ControlRequest, refused } from "~/utils/localControl";

/**
 * Brings local control back as it was left, and answers other apps for as long as
 * the app is open. Call once, from the app shell.
 */
export function useLocalControlHost() {
  const desktop = getDesktopBridge();
  if (!desktop.available) return;
  const app = useNuxtApp();
  const control = useLocalControl();

  // Following the camera costs it a question every second, so only while another app may ask
  let scope: EffectScope | null = null;
  let actions: ReturnType<typeof useControlActions> | null = null;
  watch(
    control.enabled,
    (on) => {
      scope?.stop();
      scope = null;
      actions = null;
      if (!on) return;
      scope = effectScope(true);
      scope.run(() =>
        app.runWithContext(() => {
          actions = useControlActions();
        }),
      );
    },
    { immediate: true },
  );

  async function answer({ id, action }: ControlRequest) {
    const reply = (await actions?.run(action)) ?? refused("Local control is off.");
    // It may have given up waiting, or the server may be gone
    await desktop.controlAnswer(id, reply).catch(() => {});
  }

  let gone = false;
  let unlisten: (() => void) | null = null;
  async function begin() {
    // Listening first: a request that arrives before this would wait for nothing
    const stop = await desktop.onControlRequest((request) => void answer(request));
    if (gone) return stop();
    unlisten = stop;
    await control.apply();
  }
  void begin().catch((cause: unknown) => {
    control.error.value = errorMessage(cause, "Local control could not start");
  });

  onScopeDispose(() => {
    gone = true;
    unlisten?.();
    scope?.stop();
  });
}
