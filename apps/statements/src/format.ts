import * as path from "node:path";

export interface AccountReportItem {
  bank: string;
  account: string;
  totalPdfs: number;
  parsedCount: number;
  reconciledCount: number;
  periodRange?: { first: string; last: string };
  parserCounts: Record<string, number>;
  outputPath?: string;
  parseErrors: { file: string; error: string }[];
  reconciliationFailures: { file: string; warnings: string[] }[];
}

export interface FormatOptions {
  cwd?: string;
  color?: boolean;
}

export interface ReportOptions extends FormatOptions {
  dryRun: boolean;
}

export interface HelpOptions extends FormatOptions {
  inputDir: string;
  outputDir: string;
}

interface Palette {
  bold: (s: string) => string;
  dim: (s: string) => string;
  cyan: (s: string) => string;
  gray: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  red: (s: string) => string;
}

interface CardRow {
  visible: string;
  styled: string;
  raw?: boolean;
}

function makePalette(enabled: boolean): Palette {
  const wrap = (code: string) => (s: string) => (enabled ? `\u001b[${code}m${s}\u001b[0m` : s);
  return {
    bold: wrap("1"),
    dim: wrap("2"),
    cyan: wrap("36"),
    gray: wrap("90"),
    green: wrap("32"),
    yellow: wrap("33"),
    red: wrap("31"),
  };
}

function resolvePalette(color?: boolean): Palette {
  const useColor = color ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  return makePalette(useColor);
}

const COLUMN_WIDTH = 16;

function padCell(visible: string, styled: string, width: number): string {
  const pad = Math.max(0, width - visible.length);
  return `${styled}${" ".repeat(pad)}`;
}

function formatDisplayPath(filePath: string, cwd: string): string {
  const rel = path.relative(cwd, filePath);
  return rel.startsWith("..") ? filePath : rel;
}

/** Shared rounded cyan card matching card_debt's visual style. */
function renderCard(title: string, rows: readonly CardRow[], c: Palette): string[] {
  const innerWidth = Math.max(
    title.length + 2,
    ...rows.map((row) => (row.raw ? row.visible.length : row.visible.length + 2)),
  );
  const border = (s: string) => c.cyan(s);
  const top = border(`╭${"─".repeat(innerWidth)}╮`);
  const bottom = border(`╰${"─".repeat(innerWidth)}╯`);
  const titleLine = `${border("│")} ${padCell(title, c.bold(c.cyan(title)), innerWidth - 2)} ${border("│")}`;

  const bodyLines = rows.map((row) =>
    row.raw
      ? `${border("│")}${padCell(row.visible, row.styled, innerWidth)}${border("│")}`
      : `${border("│")} ${padCell(row.visible, row.styled, innerWidth - 2)} ${border("│")}`,
  );

  return [top, titleLine, ...bodyLines, bottom];
}

function renderSummaryCard(items: readonly AccountReportItem[], dryRun: boolean, c: Palette): string[] {
  const totalAccounts = items.length;
  const totalPdfs = items.reduce((sum, item) => sum + item.totalPdfs, 0);
  const totalParsed = items.reduce((sum, item) => sum + item.parsedCount, 0);
  const totalReconciled = items.reduce((sum, item) => sum + item.reconciledCount, 0);
  const hasErrors = items.some((item) => item.parseErrors.length > 0 || item.reconciliationFailures.length > 0);

  const title = dryRun ? "STATEMENTS (DRY RUN)" : "STATEMENTS";
  const columns = [
    {
      label: "Accounts",
      value: String(totalAccounts),
      styledValue: c.bold(String(totalAccounts)),
    },
    {
      label: "Parsed",
      value: `${totalParsed}/${totalPdfs}`,
      styledValue: totalParsed === totalPdfs ? `${totalParsed}/${totalPdfs}` : c.red(`${totalParsed}/${totalPdfs}`),
    },
    {
      label: "Reconciled",
      value: `${totalReconciled}/${totalParsed}`,
      styledValue: hasErrors
        ? c.bold(c.yellow(`${totalReconciled}/${totalParsed}`))
        : c.bold(c.green(`${totalReconciled}/${totalParsed}`)),
    },
  ];

  const divider = c.gray("│");
  const labelRow: CardRow = {
    raw: true,
    visible: columns.map((col) => ` ${col.label.padEnd(COLUMN_WIDTH)} `).join("│"),
    styled: columns.map((col) => ` ${padCell(col.label, c.dim(col.label), COLUMN_WIDTH)} `).join(divider),
  };
  const valueRow: CardRow = {
    raw: true,
    visible: columns.map((col) => ` ${col.value.padEnd(COLUMN_WIDTH)} `).join("│"),
    styled: columns.map((col) => ` ${padCell(col.value, col.styledValue, COLUMN_WIDTH)} `).join(divider),
  };

  return renderCard(title, [labelRow, valueRow], c);
}

function renderTree(items: readonly AccountReportItem[], cwd: string, c: Palette): string[] {
  const lines: string[] = [];
  const byBank = Object.groupBy(items, (item) => item.bank);
  const banks = Object.keys(byBank).toSorted();

  for (const bank of banks) {
    const accounts = byBank[bank] ?? [];
    lines.push(c.bold(c.cyan(bank)));

    const maxAccountLen = Math.max(...accounts.map((a) => a.account.length));

    accounts.forEach((item, accountIndex) => {
      const isLastAccount = accountIndex === accounts.length - 1;
      const branch = c.gray(isLastAccount ? "└──" : "├──");
      const indent = c.gray(isLastAccount ? "    " : "│   ");

      const allOk =
        item.parseErrors.length === 0 &&
        item.reconciliationFailures.length === 0 &&
        item.parsedCount === item.totalPdfs;
      const statusBadge = allOk
        ? c.green(`✓ ${item.reconciledCount}/${item.totalPdfs} reconciled`)
        : c.yellow(`! ${item.reconciledCount}/${item.totalPdfs} reconciled`);

      const rangeText = item.periodRange
        ? `  ${c.dim(`(${item.periodRange.first.slice(0, 7)} → ${item.periodRange.last.slice(0, 7)})`)}`
        : "";

      const paddedAccount = item.account.padEnd(maxAccountLen);
      lines.push(`${branch} ${c.bold(paddedAccount)}  ${statusBadge}${rangeText}`);

      const details: string[] = [];

      const parsersText = Object.entries(item.parserCounts)
        .map(([id, count]) => `${id} (${count})`)
        .join(", ");
      if (parsersText) {
        details.push(`${c.dim("parsers:")} ${parsersText}`);
      }

      if (item.outputPath) {
        details.push(`${c.dim("output:")}  ${formatDisplayPath(item.outputPath, cwd)}`);
      }

      for (const err of item.parseErrors) {
        details.push(`${c.red(`✗ ${err.file}:`)} ${err.error}`);
      }

      for (const fail of item.reconciliationFailures) {
        details.push(`${c.yellow(`! ${fail.file}:`)} ${fail.warnings.join("; ")}`);
      }

      details.forEach((detail, detailIndex) => {
        const subBranch = c.gray(detailIndex === details.length - 1 ? "└──" : "├──");
        lines.push(`${indent}${subBranch} ${detail}`);
      });
    });

    lines.push("");
  }

  return lines;
}

/** Render a card_debt-style summary box followed by a bank/account tree. */
export function renderReport(items: readonly AccountReportItem[], options: ReportOptions): string {
  const c = resolvePalette(options.color);
  const cwd = options.cwd ?? process.cwd();

  const cardLines = renderSummaryCard(items, options.dryRun, c);
  const treeLines = renderTree(items, cwd, c);

  return ["", ...cardLines, "", ...treeLines].join("\n");
}

const HELP_FLAGS: readonly { flag: string; description: string }[] = [
  { flag: "-b, --bank <name>", description: "Only process statements under this bank folder." },
  { flag: "-a, --account <name>", description: "Only process statements under this account folder." },
  { flag: "    --dry-run", description: "Parse and verify reconciliation without writing JSON files." },
  { flag: "-h, --help", description: "Show this help menu." },
];

/** Render the `--help` output using the same rounded card and tree style as the report. */
export function renderHelp(options: HelpOptions): string {
  const c = resolvePalette(options.color);
  const cwd = options.cwd ?? process.cwd();

  const inputPattern = `${formatDisplayPath(options.inputDir, cwd)}/<bank>/<account>/*.pdf`;
  const outputPattern = `${formatDisplayPath(options.outputDir, cwd)}/<bank>/<account>.json`;

  const cardRows: CardRow[] = [
    {
      visible: "Extract bank statement PDFs into reconciled JSON files.",
      styled: c.dim("Extract bank statement PDFs into reconciled JSON files."),
    },
    {
      visible: "Usage:  mise run statements -- [options]",
      styled: `${c.dim("Usage:")}  ${c.bold("mise run statements -- [options]")}`,
    },
    {
      visible: `Input:  ${inputPattern}`,
      styled: `${c.dim("Input:")}  ${inputPattern}`,
    },
    {
      visible: `Output: ${outputPattern}`,
      styled: `${c.dim("Output:")} ${outputPattern}`,
    },
  ];

  const cardLines = renderCard("STATEMENTS", cardRows, c);
  const maxFlagLen = Math.max(...HELP_FLAGS.map((entry) => entry.flag.length));
  const optionLines = HELP_FLAGS.map((entry, index) => {
    const branch = c.gray(index === HELP_FLAGS.length - 1 ? "└──" : "├──");
    return `${branch} ${c.bold(entry.flag.padEnd(maxFlagLen))}  ${entry.description}`;
  });

  return [
    "",
    ...cardLines,
    "",
    c.bold(c.cyan("Options")),
    ...optionLines,
    "",
    c.dim("Parsers are selected automatically from each PDF's content."),
    "",
  ].join("\n");
}
