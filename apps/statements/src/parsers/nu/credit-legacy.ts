import { absMoney, atomsToMoney, moneyToAtoms, parseMxn, sumAtoms } from "../../money.ts";
import type { ExtractedPdf, PdfLine, PdfPage } from "../../pdf.ts";
import type {
  CreditCardReconciliation,
  CreditCardStatement,
  CreditCardSummary,
  CreditCardTransaction,
  CreditCardTransactionKind,
  Money,
} from "../../schema.ts";
import { parseSpanishDate, resolveMonthDayInPeriod, resolvePastMonthDay } from "../banamex/dates.ts";
import type { CreditCardStatementParser } from "../types.ts";

const AMOUNT_TOKEN = /^[+-]?\s*\$\s*\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/;
const DAY_MONTH_TOKEN = /^(\d{1,2})\s+([A-Z]{3})$/i;

function findAmountOnLine(line: PdfLine, minX: number): Money | undefined {
  const item = line.items.find((entry) => entry.x >= minX && AMOUNT_TOKEN.test(entry.text.trim()));
  return item ? parseMxn(item.text) : undefined;
}

function findSummaryLineAmount(lines: readonly PdfLine[], labelRegex: RegExp, valueMinX: number = 400): Money {
  const line = lines.find((entry) => labelRegex.test(entry.text));
  if (!line) {
    throw new Error(`Could not find Nu summary line matching ${labelRegex}`);
  }
  const amount = findAmountOnLine(line, valueMinX);
  if (!amount) {
    throw new Error(`Could not find amount on Nu summary line matching ${labelRegex}: "${line.text}"`);
  }
  return amount;
}

function findInlineAmount(page: PdfPage, labelRegex: RegExp): Money {
  const line = page.lines.find((entry) => labelRegex.test(entry.text));
  if (!line) {
    throw new Error(`Could not find Nu field matching ${labelRegex}`);
  }
  const match = new RegExp(`${labelRegex.source}\\s*([+-]?\\s*\\$[\\d,]+(?:\\.\\d{1,2})?)`, "i").exec(line.text);
  if (!match?.[1]) {
    throw new Error(`Could not parse inline amount for ${labelRegex} in "${line.text}"`);
  }
  return parseMxn(match[1]);
}

function parsePage1(page1: PdfPage): {
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  paymentToAvoidInterest: Money;
  minimumPayment: Money;
} {
  const text = page1.text;

  const cutMatch = /Fecha de corte:?\s+(\d{1,2}\s+[A-Z]{3}\s+\d{4})/i.exec(text);
  if (!cutMatch?.[1]) {
    throw new Error("Could not parse Nu statement cut date");
  }
  const periodEnd = parseSpanishDate(cutMatch[1]);

  const dueMatch = /Fecha límite de pago:?\s+(\d{1,2}\s+[A-Z]{3}\s+\d{4})/i.exec(text);
  if (!dueMatch?.[1]) {
    throw new Error("Could not parse Nu statement due date");
  }
  const dueDate = parseSpanishDate(dueMatch[1]);

  const periodMatch = /Periodo:?\s+(\d{1,2}\s+[A-Z]{3}(?:\s+\d{4})?)\s*-\s*(\d{1,2}\s+[A-Z]{3}(?:\s+\d{4})?)/i.exec(
    text,
  );
  if (!periodMatch?.[1]) {
    throw new Error("Could not parse Nu statement period");
  }
  const startRaw = periodMatch[1].trim();
  const periodStart = /\d{4}/.test(startRaw)
    ? parseSpanishDate(startRaw)
    : (() => {
        const m = /^(\d{1,2})\s+([A-Z]{3})$/i.exec(startRaw);
        if (!m) throw new Error(`Could not parse Nu period start: "${startRaw}"`);
        return resolvePastMonthDay(m[2] ?? "", Number(m[1]), periodEnd);
      })();

  const paymentToAvoidInterest = findInlineAmount(page1, /Pago para no generar intereses:?/);
  const minimumPayment = findInlineAmount(page1, /Pago mínimo(?:\s+requerido)?:?(?!\s*[+m])/);

  return { periodStart, periodEnd, dueDate, paymentToAvoidInterest, minimumPayment };
}

function classifyNuTransaction(
  description: string,
  category: string | undefined,
  amount: Money,
  hasInstallment: boolean,
): CreditCardTransactionKind {
  const atoms = moneyToAtoms(amount);
  const upper = description.toUpperCase();
  if (atoms < 0n) {
    if (upper.includes("PAGO A TU TARJETA") || category === "¡Muchas gracias!") return "payment";
    return "refund";
  }
  if (hasInstallment) return "installment_charge";
  if (upper.includes("INTERÉS") || upper.includes("INTERES")) return "interest";
  if (upper.includes("COMISIÓN") || upper.includes("COMISION")) return "fee";
  return "charge";
}

function parseTransactions(pdf: ExtractedPdf, periodStart: string, periodEnd: string): CreditCardTransaction[] {
  const transactions: CreditCardTransaction[] = [];
  let inTransactions = false;

  for (const page of pdf.pages) {
    const pageHasHeader = page.lines.some((line) => /^TRANSACCIONES\b/i.test(line.text));
    if (!pageHasHeader) {
      inTransactions = false;
      continue;
    }

    for (const line of page.lines) {
      const text = line.text;
      if (/^TRANSACCIONES\b/i.test(text)) {
        inTransactions = true;
        continue;
      }
      if (!inTransactions) continue;
      if (/^Saldo final del periodo\b/i.test(text) || /^En Nu usamos como referencia/i.test(text)) {
        inTransactions = false;
        continue;
      }

      const dateItem = line.items.find(
        (item) => item.x >= 80 && item.x < 150 && DAY_MONTH_TOKEN.test(item.text.trim()),
      );
      const amountItem = line.items.find((item) => item.x >= 460 && AMOUNT_TOKEN.test(item.text.trim()));
      if (!dateItem || !amountItem) continue;

      const dateMatch = DAY_MONTH_TOKEN.exec(dateItem.text.trim());
      if (!dateMatch) continue;

      const operationDate = resolveMonthDayInPeriod(dateMatch[2] ?? "", Number(dateMatch[1]), periodStart, periodEnd);
      const amount = parseMxn(amountItem.text);

      const categoryText = line.items
        .filter((item) => item.x >= 150 && item.x < 255)
        .map((item) => item.text.trim())
        .join(" ")
        .trim();

      const rawDesc = line.items
        .filter((item) => item.x >= 255 && item.x < 460)
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const instDeMatch = /\b(\d{1,2})\s+de\s+(\d{1,2})\b/i.exec(rawDesc);
      const instSlashMatch = /\s*-\s*(\d{1,2})\/(\d{1,2})\b/.exec(rawDesc);
      const installment = instDeMatch
        ? { current: Number(instDeMatch[1]), total: Number(instDeMatch[2]) }
        : instSlashMatch
          ? { current: Number(instSlashMatch[1]), total: Number(instSlashMatch[2]) }
          : undefined;
      const description = rawDesc
        .replace(/\b\d{1,2}\s+de\s+\d{1,2}\b/i, "")
        .replace(/\s*-\s*\d{1,2}\/\d{1,2}\b/, "")
        .replace(/\s+/g, " ")
        .trim();
      const category = categoryText || undefined;
      const kind = classifyNuTransaction(description, category, amount, installment !== undefined);

      transactions.push({
        operationDate,
        postingDate: null,
        description,
        ...(category ? { category } : {}),
        kind,
        amount,
        ...(installment ? { installment } : {}),
      });
    }
  }

  return transactions;
}

function buildReconciliation(
  summary: CreditCardSummary,
  transactions: readonly CreditCardTransaction[],
): CreditCardReconciliation {
  const positiveTx = transactions.filter((tx) => moneyToAtoms(tx.amount) > 0n).map((tx) => tx.amount);
  const negativeTx = transactions.filter((tx) => moneyToAtoms(tx.amount) < 0n).map((tx) => absMoney(tx.amount));

  const txChargesAtoms = sumAtoms(positiveTx);
  const txCreditsAtoms = sumAtoms(negativeTx);

  const expectedChargesAtoms =
    moneyToAtoms(summary.regularCharges) +
    moneyToAtoms(summary.installmentCharges) +
    moneyToAtoms(summary.interest) +
    moneyToAtoms(summary.fees) +
    moneyToAtoms(summary.tax);

  const chargesDiffAtoms = txChargesAtoms - expectedChargesAtoms;
  const creditsDiffAtoms = txCreditsAtoms - moneyToAtoms(summary.paymentsAndCredits);

  const computedClosing =
    moneyToAtoms(summary.previousBalance) + expectedChargesAtoms - moneyToAtoms(summary.paymentsAndCredits);
  const balanceDiffAtoms = computedClosing - moneyToAtoms(summary.paymentToAvoidInterest);

  const warnings: string[] = [];
  if (chargesDiffAtoms !== 0n) {
    warnings.push(
      `Transactions positive sum differs from summary charges by ${atomsToMoney(chargesDiffAtoms).mxn} MXN`,
    );
  }
  if (creditsDiffAtoms !== 0n) {
    warnings.push(`Transactions credits sum differs from summary credits by ${atomsToMoney(creditsDiffAtoms).mxn} MXN`);
  }
  if (balanceDiffAtoms !== 0n) {
    warnings.push(`Summary balance equation differs by ${atomsToMoney(balanceDiffAtoms).mxn} MXN`);
  }

  return {
    ok: chargesDiffAtoms === 0n && creditsDiffAtoms === 0n && balanceDiffAtoms === 0n,
    chargesDiff: atomsToMoney(chargesDiffAtoms),
    creditsDiff: atomsToMoney(creditsDiffAtoms),
    balanceDiff: atomsToMoney(balanceDiffAtoms),
    warnings,
  };
}

export const nuCreditLegacyParser: CreditCardStatementParser = {
  id: "nu-credit-legacy",
  bank: "nu",
  accountType: "credit_card",

  matches(pdf: ExtractedPdf): boolean {
    return (
      pdf.fullText.includes("Nu México Financiera") &&
      pdf.fullText.includes("USO DE TU TARJETA DE CRÉDITO") &&
      pdf.fullText.includes("RESUMEN DE TRANSACCIONES")
    );
  },

  parse(pdf: ExtractedPdf): CreditCardStatement {
    const page1 = pdf.pages[0];
    const page2 = pdf.pages[1];
    if (!page1 || !page2) {
      throw new Error(`Nu PDF "${pdf.sourceFile}" is missing expected pages`);
    }

    const { periodStart, periodEnd, dueDate, paymentToAvoidInterest, minimumPayment } = parsePage1(page1);

    const cardMatch = /TARJETA:\s*[\d•*\s]+?(\d{4})\b/i.exec(page2.text);
    const accountMatch = /NÚMERO DE CUENTA:\s*([A-Z0-9-]+)/i.exec(page2.text);
    const cardLast4 = cardMatch?.[1] ?? accountMatch?.[1]?.slice(-4) ?? "";

    const creditLimit = findInlineAmount(page2, /Límite de crédito/);
    const deferredBalance = findInlineAmount(page2, /Saldo total pendiente a meses/);
    const availableCredit = findInlineAmount(page2, /Límite disponible/);

    const resumenHeader = page2.lines.find((line) => /^RESUMEN DE TRANSACCIONES\b/i.test(line.text));
    if (!resumenHeader) {
      throw new Error("Could not find RESUMEN DE TRANSACCIONES on Nu page 2");
    }
    const summaryLines = page2.lines.filter((line) => line.y < resumenHeader.y);

    const previousBalance = findSummaryLineAmount(
      summaryLines,
      /^(?:Saldo al corte del periodo anterior|Saldo inicial del periodo)/i,
    );
    const payments = absMoney(findSummaryLineAmount(summaryLines, /^Pagos a tu tarjeta en el periodo/i));
    const purchases = findSummaryLineAmount(summaryLines, /^Compras\b/i);
    const refunds = absMoney(findSummaryLineAmount(summaryLines, /^Abonos y devoluciones/i));
    const cashAdvances = findSummaryLineAmount(summaryLines, /^Retiros de efectivo/i);
    const fees = findSummaryLineAmount(summaryLines, /^Comisiones\b/i);
    const revInterest = findSummaryLineAmount(summaryLines, /^Intereses de saldo revolvente/i);
    const msiInterest = findSummaryLineAmount(summaryLines, /^Intereses de saldo a meses/i);
    const tax = findSummaryLineAmount(summaryLines, /^IVA\b/i);
    const installmentCharges = findSummaryLineAmount(
      summaryLines,
      /^Saldo a meses con o sin intereses de este periodo/i,
    );

    const summary: CreditCardSummary = {
      previousBalance,
      regularCharges: atomsToMoney(moneyToAtoms(purchases) + moneyToAtoms(cashAdvances)),
      installmentCharges,
      interest: atomsToMoney(moneyToAtoms(revInterest) + moneyToAtoms(msiInterest)),
      fees,
      tax,
      paymentsAndCredits: atomsToMoney(moneyToAtoms(payments) + moneyToAtoms(refunds)),
      paymentToAvoidInterest,
      minimumPayment,
      deferredBalance,
      totalDebt: atomsToMoney(moneyToAtoms(paymentToAvoidInterest) + moneyToAtoms(deferredBalance)),
      creditLimit,
      availableCredit,
    };

    const transactions = parseTransactions(pdf, periodStart, periodEnd);
    const reconciliation = buildReconciliation(summary, transactions);

    return {
      sourceFile: pdf.sourceFile,
      parserId: this.id,
      format: "legacy",
      productName: "Nu Tarjeta de Crédito",
      cardLast4,
      periodStart,
      periodEnd,
      dueDate,
      summary,
      transactions,
      installmentPlans: [],
      reconciliation,
    };
  },
};
