/** How long the generated clip runs, as set in scripts/make-fixtures.mjs. */
const CLIP_SECONDS = 12;
const TICK_MS = 100;

/**
 * The clip as it arrives, and then over and over at the speed it plays. The app
 * takes the end of a stream for a camera that stopped sending, so a simulated
 * one can't end. The first time round, `public/sw.js` already sets the speed.
 */
export function endlessPreview(
  download: ReadableStream<Uint8Array>,
  clipSeconds: number,
  signal?: AbortSignal | null,
): ReadableStream<Uint8Array> {
  const ticks = (clipSeconds * 1000) / TICK_MS;
  const reader = download.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  let over = false;

  function end() {
    over = true;
    clearInterval(timer);
    void reader.cancel().catch(() => {});
  }

  async function play(controller: ReadableStreamDefaultController<Uint8Array>) {
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (over) return;
      if (done) break;
      pieces.push(value.slice());
      controller.enqueue(value);
    }
    const clip = new Uint8Array(await new Blob(pieces).arrayBuffer());
    if (over) return;
    let tick = 0;
    timer = setInterval(() => {
      if ((controller.desiredSize ?? 0) <= 0) return;
      const from = Math.round((tick * clip.length) / ticks);
      const to = Math.round(((tick + 1) * clip.length) / ticks);
      tick = (tick + 1) % ticks;
      controller.enqueue(clip.slice(from, to));
    }, TICK_MS);
  }

  return new ReadableStream({
    start(controller) {
      const fail = (cause: unknown) => {
        if (over) return;
        end();
        controller.error(cause);
      };
      signal?.addEventListener("abort", () => fail(signal.reason));
      void play(controller).catch(fail);
    },
    cancel: end,
  });
}

const looped = new Set<string>();

/**
 * Live view reads its stream with the page's own `fetch`, from an address the
 * camera side gives it. A static site has no address that never ends, so this
 * one address is answered here instead.
 */
export function loopPreviewAt(url: string): void {
  if (looped.has(url)) return;
  looped.add(url);
  const fetchFromSite = globalThis.fetch;
  globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetchFromSite(input, init);
    if (input !== url || !response.ok || !response.body) return response;
    return new Response(endlessPreview(response.body, CLIP_SECONDS, init?.signal));
  }, fetchFromSite);
}
