import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { calculate, findCard, formatMoney, isExpression, loadCards, loadSession, parseAmount, saveSession, type Card } from "./lib.ts";

describe("parseAmount", () => {
  it("parses plain numbers and decimals", () => {
    assert.equal(parseAmount("1500"), 1500);
    assert.equal(parseAmount("1500.75"), 1500.75);
    assert.equal(parseAmount(".5"), 0.5);
  });

  it("ignores $, thousands separators and spaces", () => {
    assert.equal(parseAmount("$25,000"), 25000);
    assert.equal(parseAmount(" 1 200 "), 1200);
  });

  it("evaluates sums and subtractions", () => {
    assert.equal(parseAmount("1200+350"), 1550);
    assert.equal(parseAmount("1,200 + 350.50 - 100"), 1450.5);
    assert.equal(parseAmount("-100"), -100);
  });

  it("tolerates what's half-typed: a trailing operator or dot", () => {
    assert.equal(parseAmount("1200+"), 1200);
    assert.equal(parseAmount("1200-"), 1200);
    assert.equal(parseAmount("12."), 12);
  });

  it("uses the empty value for blank input, NaN when the field is required", () => {
    assert.equal(parseAmount("", 0), 0);
    assert.equal(parseAmount("   ", 0), 0);
    assert.ok(Number.isNaN(parseAmount("")));
  });

  it("returns NaN for invalid input", () => {
    for (const raw of ["abc", "12a", "1..2", "1++2", "+", "1.2.3"]) {
      assert.ok(Number.isNaN(parseAmount(raw)), `expected NaN for "${raw}"`);
    }
  });
});

describe("isExpression", () => {
  it("detects operations between numbers", () => {
    assert.equal(isExpression("1200+350"), true);
    assert.equal(isExpression("1,200 - 50"), true);
  });

  it("is false for single (or signed) numbers", () => {
    assert.equal(isExpression("1200"), false);
    assert.equal(isExpression("-1200"), false);
    assert.equal(isExpression("$25,000"), false);
  });
});

describe("calculate", () => {
  it("computes current period debt and total liability", () => {
    // 28,500 limit − 25,000 available − 1,230 last − 500 pending
    const s = calculate(30000, 26500, 1230, 500);
    assert.equal(s.currentPeriodDebt, 1770);
    assert.equal(s.totalLiability, 2270); // current + pending
  });

  it("rounds to cents (no floating point noise)", () => {
    const s = calculate(1000, 0.1, 0.2, 0);
    assert.equal(s.currentPeriodDebt, 999.7);
  });

  it("goes negative when there's a credit balance", () => {
    assert.equal(calculate(10000, 10500, 0, 0).currentPeriodDebt, -500);
  });

  it("propagates NaN when an input is invalid", () => {
    assert.ok(Number.isNaN(calculate(10000, NaN, 0, 0).currentPeriodDebt));
  });
});

describe("findCard", () => {
  const cards: Card[] = [
    { id: 0, name: "acme basic", limit: 15000 },
    { id: 1, name: "orbit gold 1", limit: 30000 },
    { id: "trv", name: "orbit travel", limit: 80000 },
  ];

  it("matches by exact id (number or string)", () => {
    assert.equal(findCard(cards, "1")?.name, "orbit gold 1");
    assert.equal(findCard(cards, "TRV")?.name, "orbit travel");
  });

  it("matches by loose, case-insensitive name", () => {
    assert.equal(findCard(cards, "Travel")?.limit, 80000);
  });

  it("returns the first match when the name is ambiguous", () => {
    assert.equal(findCard(cards, "orbit")?.id, 1);
  });

  it("returns undefined when nothing matches", () => {
    assert.equal(findCard(cards, "zeta platinum"), undefined);
  });
});

describe("formatMoney", () => {
  it("formats as MXN and shows a dash for invalid values", () => {
    assert.equal(formatMoney(30000), "$30,000.00");
    assert.equal(formatMoney(NaN), "—");
  });
});

describe("cards & session files", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "calc-debt-"));

  it("loadCards returns [] when the file is missing or invalid", () => {
    const dir = tmp();
    assert.deepEqual(loadCards(path.join(dir, "missing.json")), []);

    const bad = path.join(dir, "cards.json");
    fs.writeFileSync(bad, "{ not json");
    const originalError = console.error;
    console.error = () => {}; // silence the expected warning
    try {
      assert.deepEqual(loadCards(bad), []);
    } finally {
      console.error = originalError;
    }
  });

  it("saveSession → loadSession round-trips and adds savedAt", () => {
    const file = path.join(tmp(), "nested", "last-session.json"); // creates missing dirs
    const form = { cardId: 1, limit: "", available: "25,000", last: "1200+30", pending: "" };

    saveSession(form, file);
    const loaded = loadSession(file);

    assert.ok(loaded);
    const { savedAt, ...rest } = loaded;
    assert.deepEqual(rest, form);
    assert.ok(!Number.isNaN(Date.parse(savedAt)));
  });

  it("loadSession returns undefined for a missing or corrupted file", () => {
    const dir = tmp();
    assert.equal(loadSession(path.join(dir, "missing.json")), undefined);

    const bad = path.join(dir, "last-session.json");
    fs.writeFileSync(bad, "garbage");
    assert.equal(loadSession(bad), undefined);
  });
});
