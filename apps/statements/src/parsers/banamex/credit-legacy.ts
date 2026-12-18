import { absMoney, atomsToMoney, moneyToAtoms, parseMxn, sumAtoms } from "../../money.ts";
import type { ExtractedPdf, PdfLine, PdfTextItem } from "../../pdf.ts";
import type {
  CreditCardReconciliation,
  CreditCardStatement,
  CreditCardSummary,
  CreditCardTransaction,
  CreditCardTransactionKind,
  InstallmentPlan,
  Money,
} from "../../schema.ts";
import type { CreditCardStatementParser } from "../types.ts";
import { parseSpanishDate, resolveMonthDayInPeriod, resolvePastMonthDay } from "../dates.ts";

const AMOUNT_TOKEN = /^-?\$?\s*\d{1,3}(?:,\d{3})*\.\d{2}-?$/;

function findAmountOnLine(items: readonly PdfTextItem[], minX: number, maxX: number): Money | undefined {
  const match = items.find((item) => item.x >= minX && item.x <= maxX && AMOUNT_TOKEN.test(item.text.trim()));
  return match ? parseMxn(match.text) : undefined;
}

function findSummaryAmount(
  lines: readonly PdfLine[],
  labelRegex: RegExp,
  labelMinX: number,
  labelMaxX: number,
  valueMinX: number,
  valueMaxX: number,
): Money {
  const matchedLine = lines.find((line) => {
    const labelText = line.items
      .filter((item) => item.x >= labelMinX && item.x <= labelMaxX)
      .map((item) => item.text.trim())
      .join(" ");
    return labelRegex.test(labelText) && findAmountOnLine(line.items, valueMinX, valueMaxX) !== undefined;
  });
  const amount = matchedLine ? findAmountOnLine(matchedLine.items, valueMinX, valueMaxX) : undefined;
  if (!amount) {
    throw new Error(`Could not find summary field matching ${labelRegex}`);
  }
  return amount;
}

function classifyTransaction(description: string, amount: Money, hasInstallment: boolean): CreditCardTransactionKind {
  const atoms = moneyToAtoms(amount);
  const upper = description.toUpperCase();
  if (atoms < 0n) {
    if (upper.includes("PAGO") || upper.includes("SU PAGO")) return "payment";
    return "refund";
  }
  if (hasInstallment) return "installment_charge";
  if (upper.includes("INTERES") || upper.includes("INTERÉS")) return "interest";
  if (upper.includes("COMISION") || upper.includes("COMISIÓN") || upper.includes("ANUALIDAD")) return "fee";
  return "charge";
}

function parsePeriod(page1Text: string): { periodStart: string; periodEnd: string } {
  const full =
    /Del\s+(\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?)\s+al\s+(\d{1,2}\s+de\s+[a-záéíóú]+\s+de\s+\d{4})/i.exec(
      page1Text,
    );
  if (!full) {
    throw new Error("Could not parse legacy Banamex statement period");
  }
  const endRaw = full[2] ?? "";
  const periodEnd = parseSpanishDate(endRaw);
  const startRaw = full[1] ?? "";
  const hasYear = /\d{4}/.test(startRaw);
  const periodStart = hasYear
    ? parseSpanishDate(startRaw)
    : (() => {
        const m = /(\d{1,2})\s+de\s+([a-záéíóú]+)/i.exec(startRaw);
        if (!m) throw new Error(`Could not parse period start: "${startRaw}"`);
        return resolvePastMonthDay(m[2] ?? "", Number(m[1]), periodEnd);
      })();
  return { periodStart, periodEnd };
}

function parseCardMetadata(page1Text: string): { productName: string; cardLast4: string; dueDate: string } {
  const cardMatch = /NÚMERO DE TARJETA\s+([\d\s*]+)/i.exec(page1Text);
  const digits = (cardMatch?.[1] ?? "").replace(/\D/g, "");
  const cardLast4 = digits.slice(-4);
  if (cardLast4.length !== 4) {
    throw new Error("Could not parse card last 4 digits in legacy statement");
  }

  const dueMatch = /FECHA LÍMITE DE PAGO\s+(\d{1,2}\s+[a-záéíóú]+,?\s+\d{4})/i.exec(page1Text);
  if (!dueMatch?.[1]) {
    throw new Error("Could not parse due date in legacy statement");
  }

  const productMatch = /Tarjeta de Crédito\s+([^\n]+(?:\n[^\n]+)?)\s+Del\s+\d/i.exec(page1Text);
  const productName = (productMatch?.[1] ?? "CITIBANAMEX").replace(/\s+/g, " ").trim();

  return {
    productName,
    cardLast4,
    dueDate: parseSpanishDate(dueMatch[1]),
  };
}

function parseOperations(pdf: ExtractedPdf, periodStart: string, periodEnd: string): CreditCardTransaction[] {
  const transactions: CreditCardTransaction[] = [];
  let inOperations = false;
  let pending: { operationDate: string; rawDesc: string } | undefined;

  const pushTx = (operationDate: string, rawDesc: string, amount: Money) => {
    const instMatch = /\b(\d{1,3})\s+de\s+(\d{1,3})\b/i.exec(rawDesc);
    const installment = instMatch ? { current: Number(instMatch[1]), total: Number(instMatch[2]) } : undefined;
    const description = rawDesc
      .replace(/\b\d{1,3}\s+de\s+\d{1,3}\b/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const kind = classifyTransaction(description, amount, installment !== undefined);
    transactions.push({
      operationDate,
      postingDate: null,
      description,
      kind,
      amount,
      ...(installment ? { installment } : {}),
    });
  };

  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const text = line.text;

      if (/^Detalle de Operaciones$/i.test(text)) {
        inOperations = true;
        continue;
      }

      if (
        inOperations &&
        (/Mensualidad\* Aplica para compras a plazos/i.test(text) ||
          /^Detalle de Pagos Interbancarios/i.test(text) ||
          /^COMPRAS CON OTRAS BILLETERAS/i.test(text) ||
          /^MENSUALIDADES SIN INTERESES/i.test(text))
      ) {
        pending = undefined;
        inOperations = false;
        continue;
      }

      if (!inOperations) continue;
      if (/^Fecha\s+Concepto/i.test(text) || /^Mensualidad\s*\*/i.test(text) || /^Página\s+\d/i.test(text)) {
        continue;
      }

      const dateItem = line.items.find((item) => item.x < 65 && /^[A-Za-z]{3}\s+\d{1,2}$/.test(item.text.trim()));
      const amountItem = line.items.find(
        (item) => item.x >= 490 && item.x <= 555 && AMOUNT_TOKEN.test(item.text.trim()),
      );

      if (dateItem) {
        const dateMatch = /^([A-Za-z]{3})\s+(\d{1,2})$/.exec(dateItem.text.trim());
        if (!dateMatch) continue;

        const operationDate = resolveMonthDayInPeriod(dateMatch[1] ?? "", Number(dateMatch[2]), periodStart, periodEnd);
        const rawDesc = line.items
          .filter((item) => item.x >= 65 && item.x < 490)
          .map((item) => item.text.trim())
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();

        if (amountItem) {
          pending = undefined;
          pushTx(operationDate, rawDesc, parseMxn(amountItem.text));
        } else {
          // Foreign-currency operations print the Pesos amount on the following TC1*/TC2* line.
          pending = { operationDate, rawDesc };
        }
        continue;
      }

      if (pending && amountItem) {
        pushTx(pending.operationDate, pending.rawDesc, parseMxn(amountItem.text));
        pending = undefined;
      }
    }
  }

  return transactions;
}

function parseInstallmentPlans(pdf: ExtractedPdf, periodEnd: string): InstallmentPlan[] {
  const plans: InstallmentPlan[] = [];
  let inMsi = false;

  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const text = line.text;
      if (/^MENSUALIDADES SIN INTERESES/i.test(text)) {
        inMsi = true;
        continue;
      }
      if (!inMsi) continue;
      if (/^Saldo pendiente\b/i.test(text) || /^Página\s+\d/i.test(text)) {
        inMsi = false;
        continue;
      }
      if (/^Fecha\s+Concepto/i.test(text) || /^Original\s+Restantes/i.test(text) || /^POR SU TARJETA/i.test(text)) {
        continue;
      }

      const dateItem = line.items.find((item) => item.x < 70 && /^[A-Za-z]{3}\s+\d{1,2}$/.test(item.text.trim()));
      if (!dateItem) continue;

      const dateMatch = /^([A-Za-z]{3})\s+(\d{1,2})$/.exec(dateItem.text.trim());
      if (!dateMatch) continue;

      const originalItem = line.items.find(
        (item) => item.x >= 310 && item.x < 410 && AMOUNT_TOKEN.test(item.text.trim()),
      );
      const remItem = line.items.find(
        (item) => item.x >= 400 && item.x < 490 && /^\d+\s+de\s+\d+$/i.test(item.text.trim()),
      );
      const balanceItem = line.items.find(
        (item) => item.x >= 490 && item.x <= 555 && AMOUNT_TOKEN.test(item.text.trim()),
      );

      if (!originalItem || !remItem || !balanceItem) continue;

      const remMatch = /^(\d+)\s+de\s+(\d+)$/i.exec(remItem.text.trim());
      if (!remMatch) continue;

      const remainingPayments = Number(remMatch[1]);
      const totalPayments = Number(remMatch[2]);
      const currentPayment = Math.max(0, totalPayments - remainingPayments);

      const description = line.items
        .filter((item) => item.x >= 70 && item.x < 310)
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      plans.push({
        purchaseDate: resolvePastMonthDay(dateMatch[1] ?? "", Number(dateMatch[2]), periodEnd),
        description,
        originalAmount: parseMxn(originalItem.text),
        monthlyPayment: null,
        remainingBalance: parseMxn(balanceItem.text),
        currentPayment,
        totalPayments,
        remainingPayments,
      });
    }
  }

  return plans;
}

function buildReconciliation(
  summary: CreditCardSummary,
  reportedPurchases: Money,
  transactions: readonly CreditCardTransaction[],
): CreditCardReconciliation {
  const positiveTx = transactions.filter((tx) => moneyToAtoms(tx.amount) > 0n).map((tx) => tx.amount);
  const negativeTx = transactions.filter((tx) => moneyToAtoms(tx.amount) < 0n).map((tx) => absMoney(tx.amount));

  const txChargesAtoms = sumAtoms(positiveTx);
  const txCreditsAtoms = sumAtoms(negativeTx);

  const expectedChargesAtoms =
    moneyToAtoms(reportedPurchases) +
    moneyToAtoms(summary.fees) +
    moneyToAtoms(summary.interest) +
    moneyToAtoms(summary.tax);
  const chargesDiffAtoms = txChargesAtoms - expectedChargesAtoms;
  const creditsDiffAtoms = txCreditsAtoms - moneyToAtoms(summary.paymentsAndCredits);

  const computedClosing =
    moneyToAtoms(summary.previousBalance) +
    moneyToAtoms(reportedPurchases) +
    moneyToAtoms(summary.fees) +
    moneyToAtoms(summary.interest) +
    moneyToAtoms(summary.tax) -
    moneyToAtoms(summary.paymentsAndCredits);
  const balanceDiffAtoms = computedClosing - moneyToAtoms(summary.paymentToAvoidInterest);

  const warnings = [
    ...(chargesDiffAtoms !== 0n
      ? [`Transactions positive sum differs from summary charges by ${atomsToMoney(chargesDiffAtoms).mxn} MXN`]
      : []),
    ...(creditsDiffAtoms !== 0n
      ? [`Transactions credits sum differs from summary credits by ${atomsToMoney(creditsDiffAtoms).mxn} MXN`]
      : []),
    ...(balanceDiffAtoms !== 0n
      ? [`Summary balance equation differs by ${atomsToMoney(balanceDiffAtoms).mxn} MXN`]
      : []),
  ];

  return {
    ok: chargesDiffAtoms === 0n && creditsDiffAtoms === 0n && balanceDiffAtoms === 0n,
    chargesDiff: atomsToMoney(chargesDiffAtoms),
    creditsDiff: atomsToMoney(creditsDiffAtoms),
    balanceDiff: atomsToMoney(balanceDiffAtoms),
    warnings,
  };
}

export const banamexCreditLegacyParser: CreditCardStatementParser = {
  id: "banamex-credit-legacy",
  bank: "banamex",
  accountType: "credit_card",

  matches(pdf: ExtractedPdf): boolean {
    const page1 = pdf.pages[0]?.text ?? "";
    return (
      /banamex/i.test(pdf.fullText) &&
      /Tarjeta de Crédito/i.test(page1) &&
      page1.includes("NIVEL DE USO") &&
      !/RESUMEN DE CARGOS Y\s*ABONOS DEL PERIODO/i.test(page1)
    );
  },

  parse(pdf: ExtractedPdf): CreditCardStatement {
    const page1 = pdf.pages[0];
    if (!page1) {
      throw new Error(`PDF "${pdf.sourceFile}" has no pages`);
    }

    const { periodStart, periodEnd } = parsePeriod(page1.text);
    const { productName, cardLast4, dueDate } = parseCardMetadata(page1.text);

    const lines = page1.lines;
    const creditLimit = findSummaryAmount(lines, /LÍMITE DE CRÉDITO/i, 295, 490, 490, 570);
    const availableCredit = findSummaryAmount(lines, /CRÉDITO DISPONIBLE/i, 295, 490, 490, 570);
    const previousBalance = findSummaryAmount(lines, /^Saldo Anterior$/i, 295, 490, 490, 570);
    const reportedPurchases = findSummaryAmount(lines, /^Compras\/Disposiciones$/i, 295, 490, 490, 570);
    const fees = findSummaryAmount(lines, /^Comisiones Cobradas$/i, 295, 490, 490, 570);
    const interest = findSummaryAmount(lines, /^Intereses Cargados$/i, 295, 490, 490, 570);
    const tax = findSummaryAmount(lines, /^IVA$/i, 295, 490, 490, 570);
    const rawPayments = findSummaryAmount(lines, /^Pagos\/Reembolsos\/Devoluciones$/i, 295, 490, 490, 570);
    const paymentsAndCredits = absMoney(rawPayments);
    const paymentToAvoidInterest = findSummaryAmount(lines, /^Saldo Actual al Corte$/i, 295, 490, 490, 570);
    const deferredBalance = findSummaryAmount(lines, /^Saldo Pagos Diferidos$/i, 295, 490, 490, 570);
    const totalDebt = findSummaryAmount(lines, /^Saldo Total$/i, 295, 490, 490, 570);
    const minimumPayment = findSummaryAmount(lines, /PAGO MÍNIMO REQUERIDO/i, 20, 220, 190, 295);

    const transactions = parseOperations(pdf, periodStart, periodEnd);
    const installmentPlans = parseInstallmentPlans(pdf, periodEnd);

    const installmentChargesAtoms = sumAtoms(
      transactions.filter((tx) => tx.kind === "installment_charge").map((tx) => tx.amount),
    );
    const regularChargesAtoms = moneyToAtoms(reportedPurchases) - installmentChargesAtoms;

    const summary: CreditCardSummary = {
      previousBalance,
      regularCharges: atomsToMoney(regularChargesAtoms),
      installmentCharges: atomsToMoney(installmentChargesAtoms),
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

    const reconciliation = buildReconciliation(summary, reportedPurchases, transactions);

    return {
      sourceFile: pdf.sourceFile,
      parserId: this.id,
      format: "legacy",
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
