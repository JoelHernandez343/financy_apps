import { describe, expect, it } from "bun:test";
import { absMoney, atomsToMoney, negateMoney, parseMxn, parseMxnToAtoms, sumAtoms } from "../src/money.ts";
import { parseSpanishDate, resolveMonthDayInPeriod, resolvePastMonthDay } from "../src/parsers/banamex/dates.ts";

describe("money helpers", () => {
  it("parses formatted MXN amounts into exact atoms (1 MXN = 10,000 atoms)", () => {
    expect(parseMxnToAtoms("0.00")).toBe(0n);
    expect(parseMxnToAtoms("$1,234.56")).toBe(12_345_600n);
    expect(parseMxnToAtoms("+ $30.00")).toBe(300_000n);
    expect(parseMxnToAtoms("- $2,500.75")).toBe(-25_007_500n);
    expect(parseMxnToAtoms("3,400.25-")).toBe(-34_002_500n);
    expect(parseMxnToAtoms("0.00-")).toBe(0n);
  });

  it("formats dual { mxn, atoms } representation", () => {
    expect(parseMxn("$1,234.56")).toEqual({ mxn: 1234.56, atoms: "12345600" });
    expect(atomsToMoney(-500_000n)).toEqual({ mxn: -50, atoms: "-500000" });
    expect(negateMoney(parseMxn("100.25"))).toEqual({ mxn: -100.25, atoms: "-1002500" });
    expect(absMoney(parseMxn("-100.25"))).toEqual({ mxn: 100.25, atoms: "1002500" });
  });

  it("sums exact atoms without floating-point drift", () => {
    const total = sumAtoms([parseMxn("0.10"), parseMxn("0.20"), parseMxn("999.70")]);
    expect(atomsToMoney(total)).toEqual({ mxn: 1000, atoms: "10000000" });
  });

  it.each(["", "abc", "--10.00", "-10.00-", "10.123"])("rejects invalid amount %j", (bad) => {
    expect(() => parseMxnToAtoms(bad)).toThrow();
  });
});

describe("Spanish date helpers", () => {
  it("parses hyphen, slash, and long Spanish date formats", () => {
    expect(parseSpanishDate("03-dic-2026")).toBe("2026-12-03");
    expect(parseSpanishDate("4-nov-2026")).toBe("2026-11-04");
    expect(parseSpanishDate("07/NOV/2026")).toBe("2026-11-07");
    expect(parseSpanishDate("23 mayo, 2024")).toBe("2024-05-23");
    expect(parseSpanishDate("03 de mayo de 2024")).toBe("2024-05-03");
  });

  it("resolves yearless dates across a Dec -> Jan period boundary", () => {
    expect(resolveMonthDayInPeriod("Dic", 15, "2024-12-04", "2025-01-03")).toBe("2024-12-15");
    expect(resolveMonthDayInPeriod("Ene", 2, "2024-12-04", "2025-01-03")).toBe("2025-01-02");
  });

  it("resolves past MSI purchase dates relative to periodEnd", () => {
    expect(resolvePastMonthDay("Mar", 5, "2024-05-03")).toBe("2024-03-05");
    expect(resolvePastMonthDay("Nov", 20, "2025-02-03")).toBe("2024-11-20");
  });
});
