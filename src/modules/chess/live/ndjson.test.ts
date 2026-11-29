import { describe, expect, it } from "vitest";
import { ndjsonLines } from "./ndjson.js";

function body(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function all(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const lines: string[] = [];
  for await (const line of ndjsonLines(stream)) lines.push(line);
  return lines;
}

describe("ndjson lines", () => {
  it("joins a line split across chunks and skips the empty keep-alive lines", async () => {
    await expect(
      all(
        body('{"id":"a"}\n{"fen":', '"x","lm":"e2e4"}\n', "\n", '{"fen":"y"}')
      )
    ).resolves.toEqual([
      '{"id":"a"}',
      '{"fen":"x","lm":"e2e4"}',
      '{"fen":"y"}',
    ]);
  });

  it("stops reading once its signal is aborted", async () => {
    const controller = new AbortController();
    const endless = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"id":"a"}\n'));
      },
    });
    const seen: string[] = [];
    const reading = (async () => {
      for await (const line of ndjsonLines(endless, controller.signal)) {
        seen.push(line);
        controller.abort();
      }
    })();
    await expect(reading).resolves.toBeUndefined();
    expect(seen).toEqual(['{"id":"a"}']);
  });

  it("frees the body when the reader leaves the loop early", async () => {
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"id":"a"}\n'));
      },
      cancel() {
        cancelled = true;
      },
    });
    for await (const _line of ndjsonLines(endless)) break;
    expect(cancelled).toBe(true);
  });
});
