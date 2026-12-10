import { EventEmitter } from "node:events";
import { stripVTControlCharacters } from "node:util";
import type { ReactElement } from "react";
import { render } from "ink";

/**
 * Minimal replacement for ink-testing-library: renders into fake streams and,
 * unlike it, exposes `waitUntilExit()` so tests can check what the app returns.
 */

class FakeStdout extends EventEmitter {
  columns = 100;
  rows = 30;
  isTTY = true;
  lastFrame = "";
  write = (frame: string, callback?: () => void) => {
    // Ignore writes with no visible text (on exit Ink writes a newline and terminal control codes)
    if (stripVTControlCharacters(frame).trim() !== "") this.lastFrame = frame;
    // Ink waits for this callback (an empty "barrier" write) before resolving waitUntilExit()
    callback?.();
    return true;
  };
}

class FakeStdin extends EventEmitter {
  isTTY = true;
  private chunk: string | null = null;
  write(data: string) {
    this.chunk = data;
    this.emit("readable");
    this.emit("data", data);
  }
  read() {
    const c = this.chunk;
    this.chunk = null;
    return c;
  }
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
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
    // TODO: isolate in a documented helper; the fakes implement only what Ink uses of each stream.
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion
    stdout: stdout as unknown as NodeJS.WriteStream,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion
    stdin: stdin as unknown as NodeJS.ReadStream,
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
