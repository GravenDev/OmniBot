/**
 * The lines of a newline-delimited JSON answer as they arrive, the empty
 * keep-alive ones left out. Aborting `signal` cancels the body, so that a
 * stream nobody reads any more frees its connection, and ends the lines;
 * so does leaving the loop early.
 */
export async function* ndjsonLines(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", cancel, { once: true });
  let pending = "";
  let ended = false;
  try {
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done) {
        ended = true;
        break;
      }
      const lines = (pending + decoder.decode(value, { stream: true })).split(
        "\n"
      );
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim()) yield line.trim();
        if (signal?.aborted) return;
      }
    }
    if (pending.trim() && !signal?.aborted) yield pending.trim();
  } finally {
    signal?.removeEventListener("abort", cancel);
    // A reader that stops early would otherwise keep the connection open.
    if (!ended) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
