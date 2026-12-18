import { absMoney, atomsToMoney, moneyToAtoms, negateMoney, parseMxn, sumAtoms } from "../../money.ts";
import type { ExtractedPdf, PdfPage, PdfTextItem } from "../../pdf.ts";
import type {
  CreditCardReconciliation,
  CreditCardStatement,
  CreditCardSummary,
  CreditCardTransaction,
  CreditCardTransactionKind,
  InstallmentPlan,
  Money,
  SpeiDetails,
} from "../../schema.ts";
import type { CreditCardStatementParser } from "../types.ts";
import { parseSpanishDate } from "../dates.ts";

const AMOUNT_TOKEN = /^[+-]?\s*\$?\s*\d{1,3}(?:,\d{3})*\.\d{2}$/;
const SHORT_DATE_TOKEN = /^\d{1,2}-[a-z]{3}-\d{4}$/i;

/** Find a `$amount` item in `[valMinX, valMaxX]` vertically aligned with a label in `[labelMinX, labelMaxX]`. */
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
    throw new Error(`Could not find universal summary label matching ${labelRegex}`);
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
    throw new Error(`Could not find amount near label ${labelRegex} (y=${Math.round(matchingLine.y)})`);
  }
  return parseMxn(best.text);
}

function classifyUniversalTransaction(
  description: string,
  amount: Money,
  hasInstallment: boolean,
): CreditCardTransactionKind {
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

function parseHeaderMetadata(page1Text: string): {
  productName: string;
  cardLast4: string;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
} {
  const periodMatch = /Periodo:\s*(\d{1,2}-[a-z]{3}-\d{4})\s+al\s+(\d{1,2}-[a-z]{3}-\d{4})/i.exec(page1Text);
  if (!periodMatch?.[1] || !periodMatch[2]) {
    throw new Error("Could not parse universal statement period");
  }

  const dueMatch = /Fecha [lI][íi]mite de pago:\s*(?:\d+\s+)?(?:[a-záéíóú]+,\s*)?(\d{1,2}-[a-z]{3}-\d{4})/i.exec(
    page1Text,
  );
  if (!dueMatch?.[1]) {
    throw new Error("Could not parse universal statement due date");
  }

  const cardMatch = /Número de tarjeta\s*:?\s*([\d\s*]+)/i.exec(page1Text);
  const digits = (cardMatch?.[1] ?? "").replace(/\D/g, "");
  const cardLast4 = digits.slice(-4);
  if (cardLast4.length !== 4) {
    throw new Error("Could not parse card last 4 digits in universal statement");
  }

  const productMatch = /Tarjeta de Crédito\s+([A-Z0-9\s]+?)(?:\s+Número|\s+Periodo|\n)/i.exec(page1Text);
  const productName = (productMatch?.[1] ?? "BANAMEX").replace(/\s+/g, " ").trim();

  return {
    productName,
    cardLast4,
    periodStart: parseSpanishDate(periodMatch[1]),
    periodEnd: parseSpanishDate(periodMatch[2]),
    dueDate: parseSpanishDate(dueMatch[1].replace(/juI/g, "jul")),
  };
}

function extractSignedAmount(items: readonly PdfTextItem[], minX: number): Money | undefined {
  const rightItems = items.filter((item) => item.x >= minX);
  const amountItem = rightItems.find((item) => AMOUNT_TOKEN.test(item.text.trim()));
  if (!amountItem) return undefined;

  const parsed = parseMxn(amountItem.text);
  // In universal format, `+` or `-` is often a separate text item to the left of `$amount`
  const signItem = rightItems.find(
    (item) => item.x < amountItem.x && (item.text.trim() === "+" || item.text.trim() === "-"),
  );
  if (signItem?.text.trim() === "-" && moneyToAtoms(parsed) > 0n) {
    return negateMoney(parsed);
  }
  return parsed;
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

      const dateItem = line.items.find((item) => item.x < 75 && SHORT_DATE_TOKEN.test(item.text.trim()));
      if (!dateItem) continue;

      const numMatchItem = line.items.find(
        (item) => item.x >= 445 && item.x < 520 && /^\d+\s+de\s+\d+$/i.test(item.text.trim()),
      );
      const amountItems = line.items.filter(
        (item) => item.x >= 275 && item.x < 455 && AMOUNT_TOKEN.test(item.text.trim()),
      );
      if (!numMatchItem || amountItems.length < 3) continue;

      const numMatch = /^(\d+)\s+de\s+(\d+)$/i.exec(numMatchItem.text.trim());
      if (!numMatch) continue;

      const currentPayment = Number(numMatch[1]);
      const totalPayments = Number(numMatch[2]);
      const remainingPayments = Math.max(0, totalPayments - currentPayment);

      const originalAmount = parseMxn(amountItems[0]?.text ?? "0");
      const remainingBalance = parseMxn(amountItems[1]?.text ?? "0");
      const monthlyPayment = parseMxn(amountItems[2]?.text ?? "0");

      const description = line.items
        .filter((item) => item.x >= 75 && item.x < 275)
        .map((item) => item.text.trim())
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      plans.push({
        purchaseDate: parseSpanishDate(dateItem.text),
        description,
        originalAmount,
        monthlyPayment,
        remainingBalance,
        currentPayment,
        totalPayments,
        remainingPayments,
      });
    }
  }

  return plans;
}

interface PendingTx {
  operationDate: string;
  postingDate: string;
  descriptionParts: string[];
  speiLines: string[];
  amount?: Money;
}

function finalizePendingTx(pending: PendingTx): CreditCardTransaction {
  if (!pending.amount) {
    throw new Error(`Transaction on ${pending.operationDate} is missing an amount`);
  }

  const rawDesc = pending.descriptionParts.join(" ").replace(/\s+/g, " ").trim();
  const instMatch = /\b(\d{1,3})\s+de\s+(\d{1,3})\b/i.exec(rawDesc);
  const installment = instMatch ? { current: Number(instMatch[1]), total: Number(instMatch[2]) } : undefined;
  const description = rawDesc
    .replace(/\b\d{1,3}\s+de\s+\d{1,3}\b/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const speiText = pending.speiLines.join(" ");
  const senderBank = /PAGO RECIBIDO DE:\s*([A-Z0-9\s]+?)(?:\s+CUENTA ORDENANTE:|$)/i.exec(speiText)?.[1]?.trim();
  const trackingKey = /CLAVE DE RASTREO:\s*([A-Z0-9]+)/i.exec(speiText)?.[1]?.trim();
  const reference = /REFERENCIA:\s*([A-Z0-9]+)/i.exec(speiText)?.[1]?.trim();
  const spei: SpeiDetails | undefined =
    senderBank || trackingKey || reference
      ? {
          ...(senderBank ? { senderBank } : {}),
          ...(trackingKey ? { trackingKey } : {}),
          ...(reference ? { reference } : {}),
        }
      : undefined;

  const kind = classifyUniversalTransaction(description, pending.amount, installment !== undefined);

  return {
    operationDate: pending.operationDate,
    postingDate: pending.postingDate,
    description,
    kind,
    amount: pending.amount,
    ...(installment ? { installment } : {}),
    ...(spei ? { spei } : {}),
  };
}

function parseTransactions(pdf: ExtractedPdf): CreditCardTransaction[] {
  const transactions: CreditCardTransaction[] = [];
  let inSection = false;
  let pending: PendingTx | undefined;

  const flushPending = () => {
    if (!pending) return;
    transactions.push(finalizePendingTx(pending));
    pending = undefined;
  };

  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const text = line.text;

      if (/^CARGOS,\s*ABONOS Y COMPRAS REGULARES/i.test(text)) {
        inSection = true;
        continue;
      }

      if (
        inSection &&
        (/^Total cargos\b/i.test(text) ||
          /^Total abonos\b/i.test(text) ||
          /^ATENCIÓN DE QUEJAS/i.test(text) ||
          /^NOTAS ACLARATORIAS/i.test(text))
      ) {
        flushPending();
        if (!/^Total cargos\b/i.test(text)) {
          inSection = false;
        }
        continue;
      }

      if (!inSection) continue;
      if (
        /^Tarjeta titular:/i.test(text) ||
        /^Fecha de la\b/i.test(text) ||
        /^operación\b/i.test(text) ||
        /^Descripción del movimiento/i.test(text) ||
        /^Página\s+\d/i.test(text) ||
        /^Número de tarjeta:/i.test(text) ||
        /^Notas:/i.test(text)
      ) {
        continue;
      }

      const dateItems = line.items.filter((item) => item.x < 150 && SHORT_DATE_TOKEN.test(item.text.trim()));
      if (dateItems.length >= 2) {
        flushPending();
        const opDate = parseSpanishDate(dateItems[0]?.text ?? "");
        const postDate = parseSpanishDate(dateItems[1]?.text ?? "");
        const descText = line.items
          .filter((item) => item.x >= 145 && item.x < 465)
          .map((item) => item.text.trim())
          .join(" ")
          .trim();
        const amount = extractSignedAmount(line.items, 465);

        pending = {
          operationDate: opDate,
          postingDate: postDate,
          descriptionParts: descText ? [descText] : [],
          speiLines: [],
          ...(amount ? { amount } : {}),
        };
        if (amount) {
          flushPending();
        }
        continue;
      }

      // Continuation line of a multi-line transaction (e.g. PAGO INTERBANCARIO SPEI block)
      if (pending) {
        const contText = line.items
          .filter((item) => item.x >= 145 && item.x < 465)
          .map((item) => item.text.trim())
          .join(" ")
          .trim();
        if (contText) {
          if (
            /PAGO RECIBIDO DE:|CUENTA ORDENANTE:|POR ORDEN DE:|CLAVE DE RASTREO:|CONCEPTO:|FECHA Y HORA|REFERENCIA:/i.test(
              contText,
            )
          ) {
            pending.speiLines.push(contText);
          } else if (pending.speiLines.length > 0) {
            pending.speiLines.push(contText);
          } else {
            pending.descriptionParts.push(contText);
          }
        }
        const amount = extractSignedAmount(line.items, 465);
        if (amount) {
          pending.amount = amount;
          flushPending();
        }
      }
    }
  }

  flushPending();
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

export const banamexCreditUniversalParser: CreditCardStatementParser = {
  id: "banamex-credit-universal",
  bank: "banamex",
  accountType: "credit_card",

  matches(pdf: ExtractedPdf): boolean {
    const page1 = pdf.pages[0]?.text ?? "";
    return (
      /banamex/i.test(pdf.fullText) &&
      /Tarjeta de Crédito/i.test(page1) &&
      /RESUMEN DE CARGOS Y\s*ABONOS DEL PERIODO/i.test(page1)
    );
  },

  parse(pdf: ExtractedPdf): CreditCardStatement {
    const page1 = pdf.pages[0];
    if (!page1) {
      throw new Error(`PDF "${pdf.sourceFile}" has no pages`);
    }

    const { productName, cardLast4, periodStart, periodEnd, dueDate } = parseHeaderMetadata(page1.text);

    // RESUMEN DE CARGOS Y ABONOS DEL PERIODO (left column: label x < 185, value 190 <= x <= 295)
    const previousBalance = findNearLabelAmount(page1, /Adeudo de[lI] periodo anterior/i, 20, 185, 190, 295);
    const regularCharges = findNearLabelAmount(page1, /Cargos regulares/i, 20, 185, 190, 295);
    const installmentCharges = findNearLabelAmount(page1, /Cargos compras a meses/i, 20, 185, 190, 295);
    const interest = findNearLabelAmount(page1, /Monto de Intereses/i, 20, 185, 190, 295);
    const fees = findNearLabelAmount(page1, /Monto de comisiones/i, 20, 185, 190, 295);
    const tax = findNearLabelAmount(page1, /IVA de Intereses/i, 20, 185, 190, 295);
    const paymentsAndCredits = absMoney(findNearLabelAmount(page1, /Pagos y\s*abonos/i, 20, 185, 190, 295));

    // Top-right payment block (label x >= 300, value x >= 490)
    const paymentToAvoidInterest = findNearLabelAmount(page1, /Pago para no generar intereses:/i, 300, 490, 490, 585);
    const minimumPayment = findNearLabelAmount(page1, /^Pago mínimo:/i, 300, 490, 490, 585);

    // Bottom-right NIVEL DE USO DE TU TARJETA (label 295..455, value 450..585)
    const deferredBalance = findNearLabelAmount(page1, /Saldo cargos a meses:/i, 295, 455, 450, 585);
    const totalDebt = findNearLabelAmount(page1, /Sa[lI]do deudor tota[lI]\s*:/i, 295, 455, 450, 585);
    const creditLimit = findNearLabelAmount(page1, /Límite de crédito\s*:/i, 295, 455, 450, 585);
    const availableCredit = findNearLabelAmount(page1, /^Crédito disponible:/i, 295, 455, 450, 585);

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
    const reconciliation = buildReconciliation(summary, transactions);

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
