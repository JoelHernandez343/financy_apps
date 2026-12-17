import { absMoney, atomsToMoney, moneyToAtoms, parseMxn, sumAtoms } from "../../money.ts";
import type { ExtractedPdf, PdfPage } from "../../pdf.ts";
import type {
  CreditCardReconciliation,
  CreditCardStatement,
  CreditCardSummary,
  CreditCardTransaction,
  CreditCardTransactionKind,
  InstallmentPlan,
  Money,
} from "../../schema.ts";
import { parseSpanishDate } from "../banamex/dates.ts";
import type { CreditCardStatementParser } from "../types.ts";

const AMOUNT_TOKEN = /^[+-]?\s*\$\s*\d{1,3}(?:,\d{3})*\.\d{2}$/;
const FULL_DATE_TOKEN = /^\d{1,2}\s+[A-Z]{3}\s+\d{4}$/i;

function findNearLabelAmount(
  page: PdfPage,
  labelRegex: RegExp,
  labelMinX: number,
  labelMaxX: number,
  valMinX: number,
  valMaxX: number,
  yRange: number = 10,
): Money {
  const matchingLine = page.lines.find((line) => {
    const label = line.items
      .filter((item) => item.x >= labelMinX && item.x <= labelMaxX)
      .map((item) => item.text.trim())
      .join(" ");
    return labelRegex.test(label);
  });

  if (!matchingLine) {
    throw new Error(`Could not find Nu universal summary label matching ${labelRegex}`);
  }

  const candidates = page.items
    .filter(
      (item) =>
        item.x >= valMinX &&
        item.x <= valMaxX &&
        Math.abs(item.y - matchingLine.y) <= yRange &&
        AMOUNT_TOKEN.test(item.text.trim()),
    )
    .toSorted((a, b) => Math.abs(a.y - matchingLine.y) - Math.abs(b.y - matchingLine.y));

  const best = candidates[0];
  if (!best) {
    throw new Error(`Could not find amount near Nu label ${labelRegex} (y=${Math.round(matchingLine.y)})`);
  }
  return parseMxn(best.text);
}

function classifyNuUniversalTransaction(
  description: string,
  amount: Money,
  hasInstallment: boolean,
): CreditCardTransactionKind {
  const atoms = moneyToAtoms(amount);
  const upper = description.toUpperCase();
  if (atoms < 0n) {
    if (upper.includes("PAGO") || upper.includes("ABONO")) return "payment";
    return "refund";
  }
  if (hasInstallment) return "installment_charge";
  if (upper.includes("INTERÉS") || upper.includes("INTERES")) return "interest";
  if (upper.includes("COMISIÓN") || upper.includes("COMISION")) return "fee";
  return "charge";
}

function parseHeaderMetadata(page1Text: string): {
  productName: string;
  cardLast4: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
} {
  const periodMatch = /Periodo:\s*(\d{1,2}\s+[A-Z]{3}\s+\d{4})\s+al\s+(\d{1,2}\s+[A-Z]{3}\s+\d{4})/i.exec(page1Text);
  if (!periodMatch?.[1] || !periodMatch[2]) {
    throw new Error("Could not parse Nu universal statement period");
  }

  const dueMatch = /Fecha límite de pago\s*:?\s*(?:[a-záéíóú]+,\s*)?(\d{1,2}\s+[A-Z]{3}\s+\d{4})/i.exec(page1Text);
  if (!dueMatch?.[1]) {
    throw new Error("Could not parse Nu universal statement due date");
  }

  const cardMatch = /Número de tarjeta:\s*[X*\d-\s]+?(\d{4})\b/i.exec(page1Text);
  const cardLast4 = cardMatch?.[1] ?? "";

  const productMatch = /Producto:\s*([^\n]+)/i.exec(page1Text);
  const productName = (productMatch?.[1] ?? "Tarjeta de Crédito Nu").trim();

  return {
    productName,
    cardLast4,
    periodStart: parseSpanishDate(periodMatch[1]),
    periodEnd: parseSpanishDate(periodMatch[2]),
    dueDate: parseSpanishDate(dueMatch[1]),
  };
}

function parseInstallmentPlans(pdf: ExtractedPdf): InstallmentPlan[] {
  const plans: InstallmentPlan[] = [];
  let inMsi = false;

  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const text = line.text;
      if (/^COMPRAS Y CARGOS DIFERIDOS A MESES SIN INTERESES$/i.test(text)) {
        inMsi = true;
        continue;
      }
      if (
        inMsi &&
        (/^CARGOS,\s*ABONOS Y COMPRAS REGULARES/i.test(text) ||
          /^COMPRAS Y CARGOS DIFERIDOS A MESES CON INTERESES/i.test(text) ||
          /^ATENCIÓN DE QUEJAS/i.test(text) ||
          /^NOTAS ACLARATORIAS/i.test(text))
      ) {
        inMsi = false;
        continue;
      }
      if (!inMsi) continue;

      const dateItem = line.items.find((item) => item.x < 100 && FULL_DATE_TOKEN.test(item.text.trim()));
      if (!dateItem) continue;

      const amountItems = line.items.filter(
        (item) => item.x >= 260 && item.x < 460 && AMOUNT_TOKEN.test(item.text.trim()),
      );
      const numItem = line.items.find((item) => item.x >= 440 && item.x < 510 && /^\d+\/\d+$/.test(item.text.trim()));
      if (amountItems.length < 3 || !numItem) continue;

      const numMatch = /^(\d+)\/(\d+)$/.exec(numItem.text.trim());
      if (!numMatch) continue;

      const currentPayment = Number(numMatch[1]);
      const totalPayments = Number(numMatch[2]);
      const remainingPayments = Math.max(0, totalPayments - currentPayment);

      const description = line.items
        .filter((item) => item.x >= 100 && item.x < 265)
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\s*-\s*\d+\/\d+\b/, "")
        .replace(/\s+/g, " ")
        .trim();

      plans.push({
        purchaseDate: parseSpanishDate(dateItem.text),
        description,
        originalAmount: parseMxn(amountItems[0]?.text ?? "0"),
        remainingBalance: parseMxn(amountItems[1]?.text ?? "0"),
        monthlyPayment: parseMxn(amountItems[2]?.text ?? "0"),
        currentPayment,
        totalPayments,
        remainingPayments,
      });
    }
  }

  return plans;
}

function parseTransactions(pdf: ExtractedPdf): CreditCardTransaction[] {
  const transactions: CreditCardTransaction[] = [];
  let inSection = false;

  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const text = line.text;

      if (/^CARGOS,\s*ABONOS Y COMPRAS REGULARES/i.test(text)) {
        inSection = true;
        continue;
      }
      if (
        inSection &&
        (/^Total de cargos\b/i.test(text) ||
          /^Total de abonos\b/i.test(text) ||
          /^ATENCIÓN DE QUEJAS/i.test(text) ||
          /^NOTAS ACLARATORIAS/i.test(text))
      ) {
        if (!/^Total de cargos\b/i.test(text)) {
          inSection = false;
        }
        continue;
      }
      if (!inSection) continue;

      const dateItems = line.items.filter((item) => item.x < 190 && FULL_DATE_TOKEN.test(item.text.trim()));
      const amountItem = line.items.find((item) => item.x >= 470 && AMOUNT_TOKEN.test(item.text.trim()));
      if (dateItems.length < 2 || !amountItem) continue;

      const operationDate = parseSpanishDate(dateItems[0]?.text ?? "");
      const postingDate = parseSpanishDate(dateItems[1]?.text ?? "");
      const amount = parseMxn(amountItem.text);

      const rawDesc = line.items
        .filter((item) => item.x >= 190 && item.x < 470)
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\|\s*RFC:\s*S\.I\.?/gi, "")
        .replace(/\s+/g, " ")
        .trim();

      const instMatch = /\s*-\s*(\d{1,2})\/(\d{1,2})\b/.exec(rawDesc);
      const installment = instMatch ? { current: Number(instMatch[1]), total: Number(instMatch[2]) } : undefined;
      const description = rawDesc
        .replace(/\s*-\s*\d{1,2}\/\d{1,2}\b/, "")
        .replace(/\s+/g, " ")
        .trim();
      const kind = classifyNuUniversalTransaction(description, amount, installment !== undefined);

      transactions.push({
        operationDate,
        postingDate,
        description,
        kind,
        amount,
        ...(installment ? { installment } : {}),
      });
    }
  }

  return transactions;
}

function parseReportedTotalCharges(pdf: ExtractedPdf): Money | undefined {
  for (const page of pdf.pages) {
    for (const line of page.lines) {
      if (!/^Total de cargos\b/i.test(line.text)) continue;
      const amountItem = line.items.find((item) => item.x >= 470 && AMOUNT_TOKEN.test(item.text.trim()));
      if (amountItem) return parseMxn(amountItem.text);
    }
  }
  return undefined;
}

function buildReconciliation(
  summary: CreditCardSummary,
  transactions: readonly CreditCardTransaction[],
  reportedTotalCharges: Money | undefined,
): CreditCardReconciliation {
  const positiveTx = transactions.filter((tx) => moneyToAtoms(tx.amount) > 0n).map((tx) => tx.amount);
  const negativeTx = transactions.filter((tx) => moneyToAtoms(tx.amount) < 0n).map((tx) => absMoney(tx.amount));

  const txChargesAtoms = sumAtoms(positiveTx);
  const txCreditsAtoms = sumAtoms(negativeTx);

  const summaryChargesAtoms =
    moneyToAtoms(summary.regularCharges) +
    moneyToAtoms(summary.installmentCharges) +
    moneyToAtoms(summary.interest) +
    moneyToAtoms(summary.fees) +
    moneyToAtoms(summary.tax);

  const expectedChargesAtoms = reportedTotalCharges ? moneyToAtoms(reportedTotalCharges) : summaryChargesAtoms;
  const chargesDiffAtoms = txChargesAtoms - expectedChargesAtoms;
  const creditsDiffAtoms = txCreditsAtoms - moneyToAtoms(summary.paymentsAndCredits);

  const computedClosing = moneyToAtoms(summary.previousBalance) + txChargesAtoms - txCreditsAtoms;
  const balanceDiffAtoms = computedClosing - moneyToAtoms(summary.paymentToAvoidInterest);

  const warnings: string[] = [];
  if (chargesDiffAtoms !== 0n) {
    warnings.push(`Transactions positive sum differs from total charges by ${atomsToMoney(chargesDiffAtoms).mxn} MXN`);
  }
  if (creditsDiffAtoms !== 0n) {
    warnings.push(`Transactions credits sum differs from summary credits by ${atomsToMoney(creditsDiffAtoms).mxn} MXN`);
  }
  if (balanceDiffAtoms !== 0n) {
    warnings.push(`Balance equation differs by ${atomsToMoney(balanceDiffAtoms).mxn} MXN`);
  }
  if (chargesDiffAtoms === 0n && balanceDiffAtoms === 0n && txChargesAtoms !== summaryChargesAtoms) {
    const netDiff = atomsToMoney(txChargesAtoms - summaryChargesAtoms).mxn;
    warnings.push(
      `Nu page-1 summary netted ${netDiff} MXN (likely a refund) out of regularCharges; transactions match Total de cargos and paymentToAvoidInterest`,
    );
  }

  return {
    ok: chargesDiffAtoms === 0n && creditsDiffAtoms === 0n && balanceDiffAtoms === 0n,
    chargesDiff: atomsToMoney(chargesDiffAtoms),
    creditsDiff: atomsToMoney(creditsDiffAtoms),
    balanceDiff: atomsToMoney(balanceDiffAtoms),
    warnings,
  };
}

export const nuCreditUniversalParser: CreditCardStatementParser = {
  id: "nu-credit-universal",
  bank: "nu",
  accountType: "credit_card",

  matches(pdf: ExtractedPdf): boolean {
    const page1 = pdf.pages[0]?.text ?? "";
    return (
      /Nu México Financiera|Tarjeta de Crédito Nu/i.test(pdf.fullText) &&
      page1.includes("RESUMEN DE CARGOS Y ABONOS DEL PERIODO")
    );
  },

  parse(pdf: ExtractedPdf): CreditCardStatement {
    const page1 = pdf.pages[0];
    if (!page1) {
      throw new Error(`Nu PDF "${pdf.sourceFile}" has no pages`);
    }

    const { productName, cardLast4, periodStart, periodEnd, dueDate } = parseHeaderMetadata(page1.text);

    const previousBalance = findNearLabelAmount(page1, /Adeudo del periodo anterior/i, 40, 215, 220, 300);
    const regularCharges = findNearLabelAmount(page1, /Cargos regulares/i, 40, 215, 220, 300);
    const installmentCharges = findNearLabelAmount(page1, /Cargos y compras a meses/i, 40, 215, 220, 300);
    const interest = findNearLabelAmount(page1, /Monto de intereses/i, 40, 215, 220, 300);
    const fees = findNearLabelAmount(page1, /Monto de comisiones/i, 40, 215, 220, 300);
    const tax = findNearLabelAmount(page1, /IVA de intereses/i, 40, 215, 220, 300);
    const paymentsAndCredits = absMoney(findNearLabelAmount(page1, /Pagos y abonos/i, 40, 215, 220, 300));
    const paymentToAvoidInterest = findNearLabelAmount(page1, /PAGO PARA NO GENERAR INTERESES/i, 40, 215, 220, 300);

    const minimumPayment = findNearLabelAmount(page1, /^Pago mínimo/i, 300, 460, 460, 580);
    const deferredBalance = findNearLabelAmount(page1, /Saldo cargos a meses/i, 300, 460, 460, 580);
    const reportedTotalDebt = findNearLabelAmount(page1, /Saldo deudor total/i, 300, 460, 460, 580);
    const creditLimit = findNearLabelAmount(page1, /Límite de crédito/i, 300, 460, 460, 580);
    const availableCredit = findNearLabelAmount(page1, /^Crédito disponible/i, 300, 460, 460, 580);

    const computedTotalDebtAtoms = moneyToAtoms(paymentToAvoidInterest) + moneyToAtoms(deferredBalance);
    const totalDebt =
      moneyToAtoms(reportedTotalDebt) === 0n && computedTotalDebtAtoms > 0n
        ? atomsToMoney(computedTotalDebtAtoms)
        : reportedTotalDebt;

    const summary: CreditCardSummary = {
      previousBalance,
      regularCharges,
      installmentCharges,
      interest,
      fees,
      tax,
      paymentsAndCredits,
      paymentToAvoidInterest,
      minimumPayment,
      deferredBalance,
      totalDebt,
      creditLimit,
      availableCredit,
    };

    const transactions = parseTransactions(pdf);
    const installmentPlans = parseInstallmentPlans(pdf);
    const reportedTotalCharges = parseReportedTotalCharges(pdf);
    const reconciliation = buildReconciliation(summary, transactions, reportedTotalCharges);

    return {
      sourceFile: pdf.sourceFile,
      parserId: this.id,
      format: "universal",
      productName,
      cardLast4,
      periodStart,
      periodEnd,
      dueDate,
      summary,
      transactions,
      installmentPlans,
      reconciliation,
    };
  },
};
