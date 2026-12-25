interface Session {
  /** Goes up whenever a connection starts or ends. */
  epoch: Ref<number>;
  resets: Map<string, () => void>;
}

const sessions = new WeakMap<object, Session>();

/**
 * Tells answers from this connection apart from answers to the last one.
 *
 * Several components use the same camera state, and any of them can be gone when
 * the connection drops. So the watch belongs to the app, and what has to be
 * forgotten is registered once by name.
 */
export function useCameraSession() {
  const app = useNuxtApp();
  let session = sessions.get(app);
  if (!session) {
    const created: Session = { epoch: ref(0), resets: new Map() };
    const status = useState<string>("camera-status", () => "disconnected");
    effectScope(true).run(() => {
      watch(
        () => status.value === "connected",
        () => {
          created.epoch.value += 1;
          for (const reset of created.resets.values()) reset();
        },
        { flush: "sync" },
      );
    });
    sessions.set(app, created);
    session = created;
  }
  const { epoch, resets } = session;

  /** Runs on every connect and disconnect, before anything else reacts to it. */
  function onSessionChange(name: string, reset: () => void) {
    if (!resets.has(name)) resets.set(name, reset);
  }

  return { epoch, onSessionChange };
}
