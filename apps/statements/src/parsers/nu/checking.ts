import { absMoney, atomsToMoney, moneyToAtoms, parseMxn, sumAtoms, ZERO_MONEY } from "../../money.ts";
import type { ExtractedPdf, PdfLine, PdfPage } from "../../pdf.ts";
import type {
  CheckingBreakdown,
  CheckingReconciliation,
  CheckingStatement,
  CheckingSummary,
  CheckingTransaction,
  Money,
} from "../../schema.ts";
import { formatIsoDate, parseSpanishDate, parseSpanishMonth, resolveMonthDayInPeriod } from "../dates.ts";
import type { CheckingStatementParser } from "../types.ts";

const AMOUNT_TOKEN = /^[+-]?\s*\$\s*\d{1,3}(?:,\d{3})*\.\d{2}$/;
const FULL_DATE_TOKEN = /^(\d{1,2})\s+([A-Z]{3})\s+(\d{4})$/i;
const SHORT_DATE_TOKEN = /^(\d{1,2})\s+([A-Z]{3})$/i;

function findPage1Amount(page1: PdfPage, labelRegex: RegExp): Money | undefined {
  const line = page1.lines.find((entry) => {
    const label = entry.items
      .filter((item) => item.x < 420)
      .map((item) => item.text.trim())
      .join(" ");
    return labelRegex.test(label);
  });
  if (!line) return undefined;
  const amountItem = line.items.find((item) => item.x >= 420 && AMOUNT_TOKEN.test(item.text.trim()));
  return amountItem ? parseMxn(amountItem.text) : undefined;
}

function requirePage1Amount(page1: PdfPage, labelRegex: RegExp, name: string): Money {
  const value = findPage1Amount(page1, labelRegex);
  if (!value) {
    throw new Error(`Could not find Nu checking summary field "${name}"`);
  }
  return value;
}

function parsePeriod(page1Text: string): { periodStart: string; periodEnd: string } {
  // "Periodo: del 01 al 31 mar 2023"
  const sameMonth = /Periodo:\s*del\s+(\d{1,2})\s+al\s+(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4})/i.exec(page1Text);
  if (sameMonth) {
    const year = Number(sameMonth[4]);
    const month = parseSpanishMonth(sameMonth[3] ?? "");
    return {
      periodStart: formatIsoDate(year, month, Number(sameMonth[1])),
      periodEnd: formatIsoDate(year, month, Number(sameMonth[2])),
    };
  }

  // "Periodo: del 01 mar al 31 abr 2023" (fallback if a period ever spans months)
  const crossMonth =
    /Periodo:\s*del\s+(\d{1,2})\s+([a-záéíóú]+)(?:\s+(\d{4}))?\s+al\s+(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4})/i.exec(
      page1Text,
    );
  if (crossMonth) {
    const endYear = Number(crossMonth[6]);
    const endMonth = parseSpanishMonth(crossMonth[5] ?? "");
    const startYear = crossMonth[3] ? Number(crossMonth[3]) : endYear;
    const startMonth = parseSpanishMonth(crossMonth[2] ?? "");
    return {
      periodStart: formatIsoDate(startYear, startMonth, Number(crossMonth[1])),
      periodEnd: formatIsoDate(endYear, endMonth, Number(crossMonth[4])),
    };
  }

  throw new Error("Could not parse Nu checking statement period");
}

function parseBreakdown(page1: PdfPage, closingBalance: Money): CheckingBreakdown | undefined {
  // 2025-2026 layout: "En su Cuenta | Total Cajitas" followed by two amounts on the next line
  const orgLineIndex = page1.lines.findIndex(
    (line) => /En su Cuenta\b/i.test(line.text) && /Total Cajitas\b/i.test(line.text),
  );
  if (orgLineIndex !== -1) {
    const valuesLine = page1.lines[orgLineIndex + 1];
    const checkingItem = valuesLine?.items.find((item) => item.x < 220 && AMOUNT_TOKEN.test(item.text.trim()));
    const savingsItem = valuesLine?.items.find((item) => item.x >= 220 && AMOUNT_TOKEN.test(item.text.trim()));
    if (checkingItem && savingsItem) {
      const availLine = page1.lines.find((line) => /Disponible 24\/7/i.test(line.text));
      const frozenLine = page1.lines.find((line) => /^Congelado\b/i.test(line.text));
      const availItem = availLine?.items.find((item) => item.x >= 280 && AMOUNT_TOKEN.test(item.text.trim()));
      const frozenItem = frozenLine?.items.find((item) => item.x >= 280 && AMOUNT_TOKEN.test(item.text.trim()));
      return {
        checking: parseMxn(checkingItem.text),
        savingsTotal: parseMxn(savingsItem.text),
        ...(availItem ? { savingsAvailable: parseMxn(availItem.text) } : {}),
        ...(frozenItem ? { savingsFrozen: parseMxn(frozenItem.text) } : {}),
      };
    }
  }

  // 2023 layout: "Saldo total de tu Cajita | $X.XX"
  const cajita = findPage1Amount(page1, /^Saldo total de tu Cajita$/i);
  if (cajita) {
    const checkingAtoms = moneyToAtoms(closingBalance) - moneyToAtoms(cajita);
    return {
      checking: atomsToMoney(checkingAtoms),
      savingsTotal: cajita,
    };
  }

  return undefined;
}

function parseDateFromLeftColumn(line: PdfLine, periodStart: string, periodEnd: string): string | undefined {
  const leftText = line.items
    .filter((item) => item.x < 125)
    .map((item) => item.text.trim())
    .join(" ")
    .trim();

  if (FULL_DATE_TOKEN.test(leftText)) {
    return parseSpanishDate(leftText);
  }
  const shortMatch = SHORT_DATE_TOKEN.exec(leftText);
  if (shortMatch) {
    return resolveMonthDayInPeriod(shortMatch[2] ?? "", Number(shortMatch[1]), periodStart, periodEnd);
  }
  return undefined;
}

function classifyNuCheckingTx(
  description: string,
  amount: Money,
): { kind: CheckingTransaction["kind"]; bucket?: string } {
  const cajitaMatch = /^(?:Dep[óo]sito en|Retiro de)\s+Cajita:?\s*(.*)$/i.exec(description);
  if (cajitaMatch) {
    const bucket = cajitaMatch[1]?.trim();
    return { kind: "internal_transfer", ...(bucket ? { bucket } : {}) };
  }

  const atoms = moneyToAtoms(amount);
  if (atoms > 0n) return { kind: "deposit" };
  if (atoms < 0n) return { kind: "withdrawal" };
  return { kind: "info" };
}

function isFooterLine(line: PdfLine): boolean {
  if (line.y <= 50) return true;
  if (line.y <= 95) {
    return /Nu México Financiera|Nubank,\s*S\.A\.|Piso 9|Ciudad de México|C\.P\.\s*11510|Teléfono:/i.test(line.text);
  }
  return false;
}

function isBoilerplateLine(line: PdfLine): boolean {
  if (line.y > 760 || isFooterLine(line)) return true;
  const text = line.text;
  return (
    /^Cuenta Nu:/i.test(text) ||
    /^MOVIMIENTOS\b/i.test(text) ||
    /^Detalle de movimientos en tu cuenta/i.test(text) ||
    /^FECHA\s+DEL\s+\d{2}/i.test(text) ||
    /^MEXICANOS$/i.test(text)
  );
}

interface PendingTx {
  date: string;
  amount: Money;
  descriptionParts: string[];
}

function parseTransactions(pdf: ExtractedPdf, periodStart: string, periodEnd: string): CheckingTransaction[] {
  const transactions: CheckingTransaction[] = [];
  let inAccountMovements = false;
  let finishedAccountMovements = false;
  let pending: PendingTx | undefined;

  const flush = () => {
    if (!pending) return;
    const description = pending.descriptionParts.join(" ").replace(/\s+/g, " ").trim();
    const { kind, bucket } = classifyNuCheckingTx(description, pending.amount);
    transactions.push({
      date: pending.date,
      description,
      kind,
      amount: pending.amount,
      runningBalance: null,
      ...(bucket ? { bucket } : {}),
    });
    pending = undefined;
  };

  for (const page of pdf.pages) {
    if (page.pageNumber === 1 || finishedAccountMovements) continue;

    if (page.lines.some((line) => /^Detalle de movimientos de tus cajitas/i.test(line.text))) {
      flush();
      finishedAccountMovements = true;
      continue;
    }

    const startsHere = page.lines.some(
      (line) => /^MOVIMIENTOS\b/i.test(line.text) || /^Detalle de movimientos en tu cuenta/i.test(line.text),
    );
    const continuesHere =
      inAccountMovements && page.lines.some((line) => /^FECHA\s+DEL\s+\d{2}\s+AL\s+\d{2}/i.test(line.text));

    if (!startsHere && !continuesHere) {
      if (inAccountMovements) {
        flush();
        finishedAccountMovements = true;
      }
      continue;
    }

    inAccountMovements = true;

    const headerLine = page.lines.find(
      (line) => /^MOVIMIENTOS\b/i.test(line.text) || /^FECHA\s+DEL\s+\d{2}/i.test(line.text),
    );
    const maxY = headerLine ? headerLine.y - 2 : 760;

    const bodyLines = page.lines.filter((line) => line.y < maxY && !isBoilerplateLine(line));

    let pendingWrappedDate: { date: string; y: number } | undefined;

    for (const line of bodyLines) {
      if (
        /^Con estos movimientos,\s*tu saldo promedio/i.test(line.text) ||
        /^Detalle de movimientos de tus cajitas/i.test(line.text)
      ) {
        flush();
        finishedAccountMovements = true;
        break;
      }

      const amountItem = line.items.find((item) => item.x >= 450 && AMOUNT_TOKEN.test(item.text.trim()));
      const lineDate = parseDateFromLeftColumn(line, periodStart, periodEnd);
      const midText = line.items
        .filter((item) => item.x >= 125 && item.x < 450)
        .map((item) => item.text.trim())
        .join(" ")
        .trim();

      // Year continuation line of a wrapped date (e.g. "[56]2026" right below "[56]30 NOV")
      const leftText = line.items
        .filter((item) => item.x < 125)
        .map((item) => item.text.trim())
        .join(" ")
        .trim();
      if (/^\d{4}$/.test(leftText) && !amountItem && !midText) {
        continue;
      }

      if (amountItem) {
        const resolvedDate =
          lineDate ??
          (pendingWrappedDate && Math.abs(pendingWrappedDate.y - line.y) <= 15 ? pendingWrappedDate.date : undefined);
        pendingWrappedDate = undefined;

        if (resolvedDate) {
          flush();
          pending = {
            date: resolvedDate,
            amount: parseMxn(amountItem.text),
            descriptionParts: midText ? [midText] : [],
          };
          continue;
        }
      }

      if (lineDate && !amountItem) {
        pendingWrappedDate = { date: lineDate, y: line.y };
        continue;
      }

      if (pending && midText) {
        pending.descriptionParts.push(midText);
      }
    }
  }

  flush();
  return transactions;
}

function buildReconciliation(
  summary: CheckingSummary,
  transactions: readonly CheckingTransaction[],
): CheckingReconciliation {
  const txDepositsAtoms = sumAtoms(transactions.filter((tx) => tx.kind === "deposit").map((tx) => tx.amount));
  const txWithdrawalsAtoms = sumAtoms(
    transactions.filter((tx) => tx.kind === "withdrawal").map((tx) => absMoney(tx.amount)),
  );

  const depositsDiffAtoms = txDepositsAtoms - moneyToAtoms(summary.totalDeposits);
  const withdrawalsDiffAtoms = txWithdrawalsAtoms - moneyToAtoms(summary.totalWithdrawals);

  const interestAtoms = summary.interestEarned ? moneyToAtoms(summary.interestEarned) : 0n;
  const feesAtoms = summary.fees ? moneyToAtoms(summary.fees) : 0n;

  const computedClosingFromTx =
    moneyToAtoms(summary.openingBalance) + txDepositsAtoms - txWithdrawalsAtoms - feesAtoms + interestAtoms;
  const balanceDiffAtoms = computedClosingFromTx - moneyToAtoms(summary.closingBalance);

  // Nu's daily compound interest can round by ±0.01 MXN (100 atoms) on the statement summary.
  const absBalanceDiff = balanceDiffAtoms < 0n ? -balanceDiffAtoms : balanceDiffAtoms;
  const txBalanceOk = absBalanceDiff <= 100n;
  const txTotalsMatchSummary = depositsDiffAtoms === 0n && withdrawalsDiffAtoms === 0n;

  const warnings: string[] = [];
  if (depositsDiffAtoms !== 0n) {
    warnings.push(`Transactions deposits sum differs from summary by ${atomsToMoney(depositsDiffAtoms).mxn} MXN`);
  }
  if (withdrawalsDiffAtoms !== 0n) {
    warnings.push(`Transactions withdrawals sum differs from summary by ${atomsToMoney(withdrawalsDiffAtoms).mxn} MXN`);
  }
  if (balanceDiffAtoms !== 0n) {
    warnings.push(`Balance equation differs by ${atomsToMoney(balanceDiffAtoms).mxn} MXN`);
  }

  // Extraction is considered reconciled when either:
  // 1. Every deposit & withdrawal matches Nu's page-1 totals, OR
  // 2. The extracted transactions reconcile directly against openingBalance -> closingBalance (within ±0.01 MXN).
  const ok = txTotalsMatchSummary || txBalanceOk;

  return {
    ok,
    depositsDiff: atomsToMoney(depositsDiffAtoms),
    withdrawalsDiff: atomsToMoney(withdrawalsDiffAtoms),
    balanceDiff: atomsToMoney(balanceDiffAtoms),
    warnings,
  };
}

export const nuCheckingParser: CheckingStatementParser = {
  id: "nu-checking",
  bank: "nu",
  accountType: "checking",

  matches(pdf: ExtractedPdf): boolean {
    const page1 = pdf.pages[0]?.text ?? "";
    return page1.includes("Cuenta Nu:") && /Nu México Financiera|Nubank,\s*S\.A\./i.test(pdf.fullText);
  },

  parse(pdf: ExtractedPdf): CheckingStatement {
    const page1 = pdf.pages[0];
    if (!page1) {
      throw new Error(`Nu checking PDF "${pdf.sourceFile}" has no pages`);
    }

    const { periodStart, periodEnd } = parsePeriod(page1.text);

    const openingBalance = requirePage1Amount(page1, /^Saldo inicial$/i, "Saldo inicial");
    const totalDeposits = absMoney(requirePage1Amount(page1, /^Dep[óo]sitos$/i, "Depósitos"));
    const totalWithdrawals = absMoney(requirePage1Amount(page1, /^Gastos$/i, "Gastos"));
    const fees = absMoney(findPage1Amount(page1, /^Comisiones cobradas por Nu$/i) ?? ZERO_MONEY);
    const interestEarned =
      findPage1Amount(page1, /^(?:Este mes,\s*tu dinero creci[óo]|Dinero generado este mes)$/i) ?? ZERO_MONEY;
    const closingBalance = requirePage1Amount(
      page1,
      /^(?:Saldo total de tu Cuenta Nu|Saldo al generar este estado de cuenta)$/i,
      "Saldo final",
    );

    const breakdown = parseBreakdown(page1, closingBalance);
    const transactions = parseTransactions(pdf, periodStart, periodEnd);

    const depositCount = transactions.filter((tx) => tx.kind === "deposit").length;
    const withdrawalCount = transactions.filter((tx) => tx.kind === "withdrawal").length;

    const summary: CheckingSummary = {
      openingBalance,
      totalDeposits,
      totalWithdrawals,
      interestEarned,
      fees,
      closingBalance,
      depositCount,
      withdrawalCount,
      ...(breakdown ? { breakdown } : {}),
    };

    const reconciliation = buildReconciliation(summary, transactions);

    return {
      sourceFile: pdf.sourceFile,
      parserId: this.id,
      productName: "Cuenta Nu",
      periodStart,
      periodEnd,
      statementDate: periodEnd,
      summary,
      transactions,
      reconciliation,
    };
  },
};
