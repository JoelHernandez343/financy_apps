/**
 * Prints the "Credit Payment" formulas (column F of the balance sheet in balance.xlsx), to paste
 * after the last filled row. Each payment date pays 3 cards, so it sums 3 consecutive rows of
 * the debt sheet's subtotal_debt column (N), e.g. =-debt!$N193 - debt!$N194 - debt!$N195.
 */
const FIRST_DEBT_ROW = 193; // first row not referenced yet (the sheet goes up to 192 today)
const CARDS_PER_PAYMENT = 3;
const PAYMENTS = 40; // two payment dates per period, 20 periods

const debtCell = (row: number) => `debt!$N${row}`;

const paymentFormula = (firstRow: number) => {
  const cells = Array.from({ length: CARDS_PER_PAYMENT }, (_, i) => debtCell(firstRow + i));
  return `=-${cells.join(" - ")}`;
};

const formulas = Array.from({ length: PAYMENTS }, (_, i) => paymentFormula(FIRST_DEBT_ROW + i * CARDS_PER_PAYMENT));
console.log(formulas.join("\n"));
