import { absMoney, atomsToMoney, moneyToAtoms, negateMoney, parseMxn, sumAtoms, ZERO_MONEY } from "../../money.ts";
import type { ExtractedPdf } from "../../pdf.ts";
import type {
  CheckingReconciliation,
  CheckingStatement,
  CheckingSummary,
  CheckingTransaction,
  Money,
} from "../../schema.ts";
import type { CheckingStatementParser } from "../types.ts";
import { parseSpanishDate, resolveMonthDayInPeriod } from "../dates.ts";

const AMOUNT_TOKEN = /^\$?\s*\d{1,3}(?:,\d{3})*\.\d{2}$/;
const DAY_MONTH_TOKEN = /^(\d{1,2})\s+([A-Z]{3})$/i;

function parseHeader(page1Text: string): {
  productName: string;
  statementDate: string;
  periodStart: string;
  periodEnd: string;
  summary: CheckingSummary;
} {
  const stmtDateMatch = /ESTADO DE CUENTA AL\s+(\d{1,2}\s+DE\s+[A-ZÁÉÍÓÚ]+\s+DE\s+\d{4})/i.exec(page1Text);
  if (!stmtDateMatch?.[1]) {
    throw new Error("Could not parse checking statement date");
  }
  const statementDate = parseSpanishDate(stmtDateMatch[1]);

  const periodMatch = /RESUMEN DEL\s+(\d{2}\/[A-Z]{3}\/\d{4})\s+AL\s+(\d{2}\/[A-Z]{3}\/\d{4})/i.exec(page1Text);
  if (!periodMatch?.[1] || !periodMatch[2]) {
    throw new Error("Could not parse checking statement period");
  }
  const periodStart = parseSpanishDate(periodMatch[1]);
  const periodEnd = parseSpanishDate(periodMatch[2]);

  const openingMatch = /Saldo Anterior\s+\$?([\d,]+\.\d{2})/i.exec(page1Text);
  const depositsMatch = /\(\+\)\s+(\d+)\s+Dep[óo]sitos?\s+\$?([\d,]+\.\d{2})/i.exec(page1Text);
  const withdrawalsMatch = /\(-\s*\)\s+(\d+)\s+Retiros?\s+\$?([\d,]+\.\d{2})/i.exec(page1Text);
  const closingMatch = /SALDO AL\s+\d{1,2}\s+DE\s+[A-ZÁÉÍÓÚ]+\s+DE\s+\d{4}\s+\$?([\d,]+\.\d{2})/i.exec(page1Text);

  if (!openingMatch?.[1] || !depositsMatch?.[2] || !withdrawalsMatch?.[2] || !closingMatch?.[1]) {
    throw new Error("Could not parse checking statement summary amounts");
  }

  const productName = page1Text.includes("MiCuenta") ? "MiCuenta" : "Banamex Checking";

  return {
    productName,
    statementDate,
    periodStart,
    periodEnd,
    summary: {
      openingBalance: parseMxn(openingMatch[1]),
      totalDeposits: parseMxn(depositsMatch[2]),
      totalWithdrawals: parseMxn(withdrawalsMatch[2]),
      closingBalance: parseMxn(closingMatch[1]),
      depositCount: Number(depositsMatch[1]),
      withdrawalCount: Number(withdrawalsMatch[1]),
    },
  };
}

interface PendingOp {
  date: string;
  descriptionParts: string[];
  withdrawal?: Money;
  deposit?: Money;
  runningBalance?: Money;
}

function finalizeOp(pending: PendingOp): CheckingTransaction {
  const description = pending.descriptionParts.join(" ").replace(/\s+/g, " ").trim();
  const runningBalance = pending.runningBalance ?? null;

  if (pending.deposit) {
    return {
      date: pending.date,
      description,
      kind: "deposit",
      amount: pending.deposit,
      runningBalance,
    };
  }
  if (pending.withdrawal) {
    return {
      date: pending.date,
      description,
      kind: "withdrawal",
      amount: negateMoney(pending.withdrawal),
      runningBalance,
    };
  }
  return {
    date: pending.date,
    description,
    kind: "info",
    amount: ZERO_MONEY,
    runningBalance,
  };
}

function parseOperations(pdf: ExtractedPdf, periodStart: string, periodEnd: string): CheckingTransaction[] {
  const transactions: CheckingTransaction[] = [];
  let inDetails = false;
  let retirosMinX = 250;
  let depositosMinX = 335;
  let saldoMinX = 415;
  let pending: PendingOp | undefined;

  const flush = () => {
    if (!pending) return;
    transactions.push(finalizeOp(pending));
    pending = undefined;
  };

  for (const page of pdf.pages) {
    const pageHasDetails = page.lines.some((line) => /^DETALLE DE OPERACIONES$/i.test(line.text));
    if (!pageHasDetails) {
      flush();
      inDetails = false;
      continue;
    }

    for (const line of page.lines) {
      const text = line.text;

      if (/^DETALLE DE OPERACIONES$/i.test(text)) {
        inDetails = true;
        continue;
      }

      if (
        inDetails &&
        (/^GRAFICO TRANSACCIONAL/i.test(text) ||
          /^COMISIONES COBRADAS/i.test(text) ||
          /^Comisión por manejo de cuenta/i.test(text) ||
          /^GLOSARIO DE ABREVIATURAS/i.test(text) ||
          /^Este documento es una representación/i.test(text) ||
          /^Banco Nacional de México/i.test(text))
      ) {
        flush();
        inDetails = false;
        continue;
      }

      if (!inDetails) continue;

      if (/^FECHA\s+CONCEPTO\s+RETIROS\s+DEPOSITOS\s+SALDO$/i.test(text)) {
        const retirosHeader = line.items.find((item) => /^RETIROS$/i.test(item.text.trim()));
        const depositosHeader = line.items.find((item) => /^DEPOSITOS$/i.test(item.text.trim()));
        const saldoHeader = line.items.find((item) => /^SALDO$/i.test(item.text.trim()));
        if (retirosHeader && depositosHeader && saldoHeader) {
          retirosMinX = retirosHeader.x - 15;
          depositosMinX = depositosHeader.x - 5;
          saldoMinX = saldoHeader.x - 10;
        }
        continue;
      }

      if (
        /^ESTADO DE CUENTA AL\b/i.test(text) ||
        /^CLIENTE:/i.test(text) ||
        /^Página:/i.test(text) ||
        /^Centro de Atención/i.test(text)
      ) {
        continue;
      }

      const dateItem = line.items.find((item) => item.x < 45 && DAY_MONTH_TOKEN.test(item.text.trim()));
      const descPart = line.items
        .filter((item) => item.x >= 45 && item.x < retirosMinX)
        .map((item) => item.text.trim())
        .join(" ")
        .trim();

      if (dateItem) {
        if (/^SALDO ANTERIOR$/i.test(descPart)) {
          continue;
        }
        flush();
        const match = DAY_MONTH_TOKEN.exec(dateItem.text.trim());
        if (!match) continue;
        const date = resolveMonthDayInPeriod(match[2] ?? "", Number(match[1]), periodStart, periodEnd);
        pending = {
          date,
          descriptionParts: descPart ? [descPart] : [],
        };
      } else if (pending && descPart) {
        pending.descriptionParts.push(descPart);
      }

      if (!pending) continue;

      for (const item of line.items) {
        if (item.x < retirosMinX || !AMOUNT_TOKEN.test(item.text.trim())) continue;
        const amount = parseMxn(item.text);
        if (item.x >= saldoMinX) {
          pending.runningBalance = amount;
        } else if (item.x >= depositosMinX) {
          pending.deposit = amount;
        } else {
          pending.withdrawal = amount;
        }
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

  const computedClosing =
    moneyToAtoms(summary.openingBalance) + moneyToAtoms(summary.totalDeposits) - moneyToAtoms(summary.totalWithdrawals);
  const balanceDiffAtoms = computedClosing - moneyToAtoms(summary.closingBalance);

  const warnings: string[] = [];
  if (depositsDiffAtoms !== 0n) {
    warnings.push(`Transactions deposits sum differs from summary by ${atomsToMoney(depositsDiffAtoms).mxn} MXN`);
  }
  if (withdrawalsDiffAtoms !== 0n) {
    warnings.push(`Transactions withdrawals sum differs from summary by ${atomsToMoney(withdrawalsDiffAtoms).mxn} MXN`);
  }
  if (balanceDiffAtoms !== 0n) {
    warnings.push(`Summary balance equation differs by ${atomsToMoney(balanceDiffAtoms).mxn} MXN`);
  }

  return {
    ok: depositsDiffAtoms === 0n && withdrawalsDiffAtoms === 0n && balanceDiffAtoms === 0n,
    depositsDiff: atomsToMoney(depositsDiffAtoms),
    withdrawalsDiff: atomsToMoney(withdrawalsDiffAtoms),
    balanceDiff: atomsToMoney(balanceDiffAtoms),
    warnings,
  };
}

export const banamexCheckingParser: CheckingStatementParser = {
  id: "banamex-checking",
  bank: "banamex",
  accountType: "checking",

  matches(pdf: ExtractedPdf): boolean {
    const page1 = pdf.pages[0]?.text ?? "";
    return (
      page1.includes("RESUMEN GENERAL") &&
      page1.includes("ESTADO DE CUENTA AL ") &&
      !page1.includes("Tarjeta de Crédito")
    );
  },

  parse(pdf: ExtractedPdf): CheckingStatement {
    const page1 = pdf.pages[0];
    if (!page1) {
      throw new Error(`PDF "${pdf.sourceFile}" has no pages`);
    }

    const { productName, statementDate, periodStart, periodEnd, summary } = parseHeader(page1.text);
    const transactions = parseOperations(pdf, periodStart, periodEnd);
    const reconciliation = buildReconciliation(summary, transactions);

    return {
      sourceFile: pdf.sourceFile,
      parserId: this.id,
      productName,
      periodStart,
      periodEnd,
      statementDate,
      summary,
      transactions,
      reconciliation,
    };
  },
};
