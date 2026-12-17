import { describe, expect, it } from "bun:test";
import { renderHelp, renderReport } from "../src/format.ts";

describe("renderReport", () => {
  it("renders a rounded summary card and a bank/account tree", () => {
    const out = renderReport(
      [
        {
          bank: "acme_bank",
          account: "card_a",
          totalPdfs: 2,
          parsedCount: 2,
          reconciledCount: 2,
          periodRange: { first: "2026-01-03", last: "2026-02-03" },
          parserCounts: { "acme-credit": 2 },
          outputPath: "/repo/out/statements/acme_bank/card_a.json",
          parseErrors: [],
          reconciliationFailures: [],
        },
        {
          bank: "acme_bank",
          account: "checking",
          totalPdfs: 1,
          parsedCount: 1,
          reconciledCount: 0,
          periodRange: { first: "2026-02-06", last: "2026-02-06" },
          parserCounts: { "acme-checking": 1 },
          parseErrors: [],
          reconciliationFailures: [{ file: "2026-02.pdf", warnings: ["diff 1.00 MXN"] }],
        },
      ],
      { dryRun: false, cwd: "/repo", color: false },
    );

    expect(out).toContain("╭");
    expect(out).toContain("STATEMENTS");
    expect(out).toContain("3/3");
    expect(out).toContain("2/3");
    expect(out).toContain("acme_bank");
    expect(out).toContain("├── card_a    ✓ 2/2 reconciled  (2026-01 → 2026-02)");
    expect(out).toContain("out/statements/acme_bank/card_a.json");
    expect(out).toContain("└── checking  ! 0/1 reconciled  (2026-02 → 2026-02)");
    expect(out).toContain("! 2026-02.pdf: diff 1.00 MXN");
  });
});

describe("renderHelp", () => {
  it("renders the shared summary card and options tree", () => {
    const out = renderHelp({
      inputDir: "/repo/data/statements",
      outputDir: "/repo/out/statements",
      cwd: "/repo",
      color: false,
    });

    expect(out).toContain("╭");
    expect(out).toContain("STATEMENTS");
    expect(out).toContain("Input:  data/statements/<bank>/<account>/*.pdf");
    expect(out).toContain("Output: out/statements/<bank>/<account>.json");
    expect(out).toContain("├── -b, --bank <name>");
    expect(out).toContain("└── -h, --help");
  });
});
