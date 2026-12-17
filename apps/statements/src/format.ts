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

export interface ReportOptions {
  dryRun: boolean;
  cwd?: string;
  color?: boolean;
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

const COLUMN_WIDTH = 16;

function padCell(visible: string, styled: string, width: number): string {
  const pad = Math.max(0, width - visible.length);
  return `${styled}${" ".repeat(pad)}`;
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

  // Each column has 1 space left + COLUMN_WIDTH + 1 space right; separated by `│`
  const innerWidth = columns.length * (COLUMN_WIDTH + 2) + (columns.length - 1);
  const border = (s: string) => c.cyan(s);
  const divider = c.gray("│");

  const top = border(`╭${"─".repeat(innerWidth)}╮`);
  const bottom = border(`╰${"─".repeat(innerWidth)}╯`);
  const titleLine = `${border("│")} ${padCell(title, c.bold(c.cyan(title)), innerWidth - 2)} ${border("│")}`;

  const labelRow =
    border("│") +
    columns.map((col) => ` ${padCell(col.label, c.dim(col.label), COLUMN_WIDTH)} `).join(divider) +
    border("│");

  const valueRow =
    border("│") +
    columns.map((col) => ` ${padCell(col.value, col.styledValue, COLUMN_WIDTH)} `).join(divider) +
    border("│");

  return [top, titleLine, labelRow, valueRow, bottom];
}

function formatDisplayPath(filePath: string, cwd: string): string {
  const rel = path.relative(cwd, filePath);
  return rel.startsWith("..") ? filePath : rel;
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
  const useColor = options.color ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  const cwd = options.cwd ?? process.cwd();
  const c = makePalette(useColor);

  const cardLines = renderSummaryCard(items, options.dryRun, c);
  const treeLines = renderTree(items, cwd, c);

  return ["", ...cardLines, "", ...treeLines].join("\n");
}
