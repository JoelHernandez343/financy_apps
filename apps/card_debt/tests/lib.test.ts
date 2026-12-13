import { describe, expect, it, spyOn } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  calculate,
  findCard,
  formatMoney,
  isExpression,
  loadCards,
  loadSession,
  parseAmount,
  saveSession,
  type Card,
} from "../src/lib.ts";

describe("parseAmount", () => {
  it("parses plain numbers and decimals", () => {
    expect(parseAmount("1500")).toBe(1500);
    expect(parseAmount("1500.75")).toBe(1500.75);
    expect(parseAmount(".5")).toBe(0.5);
  });

  it("ignores $, thousands separators and spaces", () => {
    expect(parseAmount("$25,000")).toBe(25000);
    expect(parseAmount(" 1 200 ")).toBe(1200);
  });

  it("evaluates sums and subtractions", () => {
    expect(parseAmount("1200+350")).toBe(1550);
    expect(parseAmount("1,200 + 350.50 - 100")).toBe(1450.5);
    expect(parseAmount("-100")).toBe(-100);
  });

  it("tolerates what's half-typed: a trailing operator or dot", () => {
    expect(parseAmount("1200+")).toBe(1200);
    expect(parseAmount("1200-")).toBe(1200);
    expect(parseAmount("12.")).toBe(12);
  });

  it("uses the empty value for blank input, NaN when the field is required", () => {
    expect(parseAmount("", 0)).toBe(0);
    expect(parseAmount("   ", 0)).toBe(0);
    expect(parseAmount("")).toBeNaN();
  });

  it.each(["abc", "12a", "1..2", "1++2", "+", "1.2.3"])("returns NaN for invalid input %p", (raw) => {
    expect(parseAmount(raw)).toBeNaN();
  });
});

describe("isExpression", () => {
  it("detects operations between numbers", () => {
    expect(isExpression("1200+350")).toBe(true);
    expect(isExpression("1,200 - 50")).toBe(true);
  });

  it("is false for single (or signed) numbers", () => {
    expect(isExpression("1200")).toBe(false);
    expect(isExpression("-1200")).toBe(false);
    expect(isExpression("$25,000")).toBe(false);
  });
});

describe("calculate", () => {
  it("computes current period debt and total liability", () => {
    // 30,000 limit − 26,500 available − 1,230 last − 500 pending
    const s = calculate(30000, 26500, 1230, 500);
    expect(s.currentPeriodDebt).toBe(1770);
    expect(s.totalLiability).toBe(2270); // current + pending
  });

  it("rounds to cents (no floating point noise)", () => {
    const s = calculate(1000, 0.1, 0.2, 0);
    expect(s.currentPeriodDebt).toBe(999.7);
  });

  it("goes negative when there's a credit balance", () => {
    expect(calculate(10000, 10500, 0, 0).currentPeriodDebt).toBe(-500);
  });

  it("propagates NaN when an input is invalid", () => {
    expect(calculate(10000, NaN, 0, 0).currentPeriodDebt).toBeNaN();
  });
});

describe("findCard", () => {
  const cards: Card[] = [
    { id: 0, name: "acme basic", limit: 15000 },
    { id: 1, name: "orbit gold 1", limit: 30000 },
    { id: "trv", name: "orbit travel", limit: 80000 },
  ];

  it("matches by exact id (number or string)", () => {
    expect(findCard(cards, "1")?.name).toBe("orbit gold 1");
    expect(findCard(cards, "TRV")?.name).toBe("orbit travel");
  });

  it("matches by loose, case-insensitive name", () => {
    expect(findCard(cards, "Travel")?.limit).toBe(80000);
  });

  it("returns the first match when the name is ambiguous", () => {
    expect(findCard(cards, "orbit")?.id).toBe(1);
  });

  it("returns undefined when nothing matches", () => {
    expect(findCard(cards, "zeta platinum")).toBeUndefined();
  });
});

describe("formatMoney", () => {
  it("formats as MXN and shows a dash for invalid values", () => {
    expect(formatMoney(30000)).toBe("$30,000.00");
    expect(formatMoney(NaN)).toBe("—");
  });
});

describe("cards & session files", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "card-debt-"));

  it("loadCards returns [] when the file is missing or invalid", () => {
    const dir = tmp();
    expect(loadCards(path.join(dir, "missing.json"))).toEqual([]);

    const bad = path.join(dir, "cards.json");
    using error = spyOn(console, "error").mockImplementation(() => {}); // restored at the end of the test
    fs.writeFileSync(bad, "{ not json");
    expect(loadCards(bad)).toEqual([]);
    fs.writeFileSync(bad, JSON.stringify([{ id: 0, name: "acme basic", limit: "15000" }])); // limit as text
    expect(loadCards(bad)).toEqual([]);
    expect(error).toHaveBeenCalledTimes(2); // one warning per bad file
  });

  it("saveSession → loadSession round-trips and adds savedAt", () => {
    const file = path.join(tmp(), "nested", "last-session.json"); // creates missing dirs
    const form = { cardId: 1, limit: "", available: "25,000", last: "1200+30", pending: "" };

    saveSession(form, file);
    const loaded = loadSession(file);

    expect(loaded).toEqual({ ...form, savedAt: expect.any(String) });
    expect(Date.parse(loaded?.savedAt ?? "")).not.toBeNaN();
  });

  it("loadSession returns undefined for a missing or corrupted file", () => {
    const dir = tmp();
    expect(loadSession(path.join(dir, "missing.json"))).toBeUndefined();

    const bad = path.join(dir, "last-session.json");
    fs.writeFileSync(bad, "garbage");
    expect(loadSession(bad)).toBeUndefined();
    fs.writeFileSync(bad, JSON.stringify({ cardId: 1 })); // valid JSON, wrong shape
    expect(loadSession(bad)).toBeUndefined();
  });
});
