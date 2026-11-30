import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { NodeEngine } from "./stockfish.service.js";

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdin: EventEmitter & { write: ReturnType<typeof vi.fn> };
    stdout: EventEmitter;
    stderr: EventEmitter;
    killed: boolean;
    kill: () => void;
  };
  child.stdin = Object.assign(new EventEmitter(), { write: vi.fn() });
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = vi.fn();
  return child;
}

describe("NodeEngine", () => {
  it("survives a write to a Stockfish that has died, and reports it", () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    const onError = vi.fn();
    engine.on("error", onError);

    // EPIPE: an 'error' with no listener would crash the whole bot.
    expect(() =>
      child.stdin.emit("error", new Error("write EPIPE"))
    ).not.toThrow();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("EPIPE"));
  });

  it("fails the next command at once once Stockfish has exited", async () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    child.emit("close", 1);

    const onError = vi.fn();
    engine.on("error", onError);
    engine.sendCommand("isready");
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(expect.stringContaining("code 1"));
    expect(child.stdin.write).not.toHaveBeenCalled();
  });

  it("does not abort the analysis on a warning written to stderr", () => {
    const child = fakeChild();
    const engine = new NodeEngine(child as unknown as ChildProcess);
    const onError = vi.fn();
    engine.on("error", onError);

    child.stderr.emit(
      "data",
      "info string NNUE file not found, using fallback"
    );

    expect(onError).not.toHaveBeenCalled();
  });
});
