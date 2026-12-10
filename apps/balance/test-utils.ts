import { Readable, Writable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import type { ReactElement } from "react";
import { render } from "ink";

/**
 * Minimal replacement for ink-testing-library: renders into fake streams and,
 * unlike it, exposes `waitUntilExit()` so tests can check what the app returns.
 */

/** Collects what Ink writes; a real Writable, so Ink accepts it without a type assertion. */
class FakeStdout extends Writable {
  columns = 100;
  rows = 30;
  isTTY = true;
  lastFrame = "";

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    const frame = chunk.toString();
    // Ignore writes with no visible text (on exit Ink writes a newline and terminal control codes)
    if (stripVTControlCharacters(frame).trim() !== "") this.lastFrame = frame;
    // Ink waits for the write callback (an empty "barrier" write) before resolving waitUntilExit()
    callback();
  }
}

/** Feeds keys to Ink; a real Readable, plus the TTY bits Ink checks for raw mode. */
class FakeStdin extends Readable {
  isTTY = true;

  override _read() {} // data only arrives through write()

  write(data: string) {
    this.push(data);
  }

  setRawMode() {
    return this;
  }

  ref() {
    return this;
  }

  unref() {
    return this;
  }
}

export const KEYS = {
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  tab: "\t",
  shiftTab: "\x1b[Z",
  enter: "\r",
  escape: "\x1b",
  backspace: "\x7f",
  delete: "\x1b[3~",
  home: "\x1b[H",
  end: "\x1b[F",
  ctrlU: "\x15",
  ctrlC: "\x03",
} as const;

/** Lets React/Ink process pending updates (and Ink's escape-key timeout). */
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export function renderApp(tree: ReactElement) {
  const stdout = new FakeStdout();
  const stdin = new FakeStdin();
  const instance = render(tree, {
    stdout,
    stdin,
    debug: true, // write every frame, no throttling
    exitOnCtrlC: false,
    patchConsole: false,
  });

  return {
    /** Last rendered frame, without colors. */
    frame: () => stripVTControlCharacters(stdout.lastFrame),
    /** Sends each key/text separately, like a person typing. */
    press: async (...keys: string[]) => {
      for (const k of keys) {
        stdin.write(k);
        // A lone ESC is ambiguous (could start a sequence); Ink waits a bit before treating it as Escape
        await settle(k === KEYS.escape ? 100 : 0);
      }
    },
    waitUntilExit: () => instance.waitUntilExit(),
    unmount: () => instance.unmount(),
  };
}
