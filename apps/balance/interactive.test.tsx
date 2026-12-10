import { afterEach, describe, expect, it } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { App, renderSummary, type InitialValues } from "./interactive.tsx";
import type { Card } from "./lib.ts";
import { KEYS, renderApp } from "./test-utils.ts";

const cards: Card[] = [
  { id: 0, name: "acme basic", limit: 15000 },
  { id: 1, name: "orbit gold 1", limit: 30000 },
];

let current: ReturnType<typeof renderApp> | undefined;

function setup(initial: InitialValues = {}) {
  current = renderApp(<App cards={cards} initial={initial} />);
  return current;
}

afterEach(() => {
  current?.unmount();
  current = undefined;
});

/** The line of a given field, e.g. row(frame, "Available") → "❯ Available  25,000". */
const row = (frame: string, label: string) => frame.split("\n").find((l) => l.includes(` ${label} `)) ?? "";
const focusedRow = (frame: string) => frame.split("\n").find((l) => l.startsWith("❯")) ?? "";

describe("interactive form", () => {
  it("starts empty on the card selector, with placeholders and no debt", () => {
    const { frame } = setup();
    const f = frame();

    expect(focusedRow(f)).toMatch(/Card\s+‹ acme basic ›/);
    expect(row(f, "Available")).toMatch(/required/);
    expect(row(f, "Last")).toMatch(/empty → 0/);
    expect(f).toMatch(/\$15,000\.00/); // limit is known
    expect(f).toMatch(/—/); // debt isn't, Available is missing
  });

  it("starts on Card even when the card comes preselected (last run or -c)", () => {
    const { frame } = setup({ cardIndex: 1, available: "25000" });
    expect(focusedRow(frame())).toMatch(/Card\s+‹ orbit gold 1 ›/);
  });

  it("recalculates the summary while typing", async () => {
    const { frame, press } = setup({ cardIndex: 1 });

    await press(KEYS.down, "2", "5", "0", "0", "0");
    expect(frame()).toMatch(/\$5,000\.00/); // 30,000 − 25,000

    await press(KEYS.down, "1", "0", "0", "0");
    // current = 30,000 − 25,000 − 1,000 = 4,000; total = current + pending (0)
    expect(frame()).toMatch(/\$4,000\.00\s+│\s+\$4,000\.00/);
  });

  it("shows the result of sums and flags invalid input", async () => {
    const { frame, press } = setup({ cardIndex: 1, available: "25000" });

    await press(KEYS.down, KEYS.down, KEYS.down, "1200+300");
    expect(row(frame(), "Pending")).toMatch(/1200\+300\s+= \$1,500\.00/);

    await press(KEYS.ctrlU, "1..2");
    expect(row(frame(), "Pending")).toMatch(/invalid number/);
  });

  it("ignores letters and supports backspace / ctrl+u", async () => {
    const { frame, press } = setup({ cardIndex: 1 });

    await press(KEYS.down, "1", "a", "b", "2", "3");
    expect(row(frame(), "Available")).toMatch(/123/);

    await press(KEYS.backspace);
    expect(row(frame(), "Available")).toMatch(/12(?!3)/);

    await press(KEYS.ctrlU);
    expect(row(frame(), "Available")).toMatch(/required/);
  });

  it("←/→ move the caret inside a number to insert and delete there", async () => {
    const { frame, press } = setup({ cardIndex: 1 });
    const available = () => row(frame(), "Available");

    await press(KEYS.down, "1200");
    await press(KEYS.left, KEYS.left, "5"); // 12|00 → 125|00
    expect(available()).toMatch(/12500/);

    await press(KEYS.backspace); // removes the 5 before the caret
    expect(available()).toMatch(/1200(?!0)/);

    await press(KEYS.home, KEYS.delete); // removes the 1 after the caret
    expect(available()).toMatch(/Available\s+200/);

    await press(KEYS.end, "0"); // back to the end
    expect(available()).toMatch(/Available\s+2000/);
    expect(frame()).toMatch(/\$28,000\.00/); // 30,000 − 2,000: still recalculating
  });

  it("the caret goes to the end when entering another field", async () => {
    const { frame, press } = setup({ cardIndex: 1, available: "100", last: "50" });

    await press(KEYS.down, KEYS.home, KEYS.down, "1"); // Home in Available, then type in Last
    expect(row(frame(), "Last")).toMatch(/501/);
    expect(row(frame(), "Available")).toMatch(/Available\s+100/);
  });

  it("moves between fields with arrows/tab and wraps around", async () => {
    const { frame, press } = setup();

    await press(KEYS.down);
    expect(focusedRow(frame())).toMatch(/Available/);
    await press(KEYS.tab, KEYS.tab);
    expect(focusedRow(frame())).toMatch(/Pending/);
    await press(KEYS.down);
    expect(focusedRow(frame())).toMatch(/Card/); // wrapped
    await press(KEYS.up);
    expect(focusedRow(frame())).toMatch(/Pending/);
    await press(KEYS.shiftTab);
    expect(focusedRow(frame())).toMatch(/Last/);
  });

  it("changes card with ←/→ and number keys, updating the limit", async () => {
    const { frame, press } = setup();

    await press(KEYS.right);
    expect(frame()).toMatch(/‹ orbit gold 1 ›/);
    expect(frame()).toMatch(/\$30,000\.00/);

    await press(KEYS.left);
    expect(frame()).toMatch(/‹ acme basic ›/);

    await press("2");
    expect(frame()).toMatch(/‹ orbit gold 1 ›/);
  });

  it("'Manual limit' shows a Limit field used for the calculation", async () => {
    const { frame, press } = setup();

    await press(KEYS.left); // wraps to the last option
    expect(frame()).toMatch(/‹ Manual limit ›/);
    expect(row(frame(), "Limit")).toMatch(/required/);

    await press(KEYS.down, "10000", KEYS.down, "4000");
    expect(frame()).toMatch(/\$10,000\.00\s+│\s+\$6,000\.00\s+│\s+\$6,000\.00/);
  });

  it("shows the restored-session notice only when values come from the last run", () => {
    expect(setup({ restoredAt: "2026-11-08T06:00:00.000Z" }).frame()).toMatch(/Restored last run/);
    current?.unmount();
    expect(setup().frame()).not.toMatch(/Restored last run/);
  });
});

describe("quitting", () => {
  it("returns undefined when nothing changed (so the last run isn't overwritten)", async () => {
    const { press, waitUntilExit } = setup({ cardIndex: 1, available: "25000" });
    await press(KEYS.escape);
    expect(await waitUntilExit()).toBeUndefined();
  });

  it("returns the form when something changed (Esc)", async () => {
    const { press, waitUntilExit } = setup({ cardIndex: 1, available: "25000" });
    await press(KEYS.down, KEYS.down, "500", KEYS.escape);
    expect(await waitUntilExit()).toEqual({
      cardId: 1,
      limit: "",
      available: "25000",
      last: "500",
      pending: "",
    });
  });

  it("leaves the last frame on screen without caret or focus marker", async () => {
    // (No colors in tests, so the inverse caret can't be seen; it's hidden by the same flag as ❯)
    const { frame, press, waitUntilExit } = setup({ cardIndex: 1 });
    await press(KEYS.down, "25000", KEYS.left, KEYS.left);
    expect(focusedRow(frame())).toMatch(/Available/);

    await press(KEYS.enter);
    await waitUntilExit();
    expect(frame()).not.toMatch(/❯/);
    expect(row(frame(), "Available")).toMatch(/25000/); // the values stay
  });

  it("Enter quits too, returning the form", async () => {
    const { press, waitUntilExit } = setup({ cardIndex: 1, available: "25000" });
    await press(KEYS.down, KEYS.down, "500", KEYS.enter);
    expect(await waitUntilExit()).toEqual({ cardId: 1, limit: "", available: "25000", last: "500", pending: "" });
  });

  it("returns the form on Ctrl+C too, with cardId null for a manual limit", async () => {
    const { press, waitUntilExit } = setup();
    await press(KEYS.left, KEYS.down, "9000", KEYS.ctrlC);
    expect(await waitUntilExit()).toEqual({
      cardId: null,
      limit: "9000",
      available: "",
      last: "",
      pending: "",
    });
  });

  it("changing the card and going back counts as unchanged", async () => {
    const { press, waitUntilExit } = setup({ cardIndex: 0 });
    await press(KEYS.right, KEYS.left, KEYS.escape);
    expect(await waitUntilExit()).toBeUndefined();
  });
});

describe("non-interactive report", () => {
  const report = (...args: Parameters<typeof renderSummary>) => stripVTControlCharacters(renderSummary(...args));

  it("shows the same summary table plus the formatted values", () => {
    const out = report({
      title: "orbit gold 1",
      limit: 30000,
      values: { available: "25,000", last: "1200+30", pending: "" },
    });

    expect(out).toMatch(/ORBIT GOLD 1/);
    expect(out).toMatch(/\$30,000\.00\s+│\s+\$3,770\.00\s+│\s+\$3,770\.00/);
    expect(row(out, "Available")).toMatch(/\$25,000\.00$/);
    expect(row(out, "Last")).toMatch(/\$1,230\.00\s+\(1200\+30\)/); // shows the operation that was typed
    expect(row(out, "Pending")).toMatch(/\$0\.00/); // empty → 0
    expect(out).not.toMatch(/❯|↑↓/); // no focus marker or key help
  });

  it("includes the Limit row only for a manual limit", () => {
    const values = { available: "4000", last: "", pending: "" };
    expect(row(report({ title: "x", limit: 10000, values }), "Limit")).toBe("");
    expect(row(report({ title: "x", limit: 10000, values: { ...values, limit: "10000" } }), "Limit")).toMatch(
      /\$10,000\.00/,
    );
  });
});
