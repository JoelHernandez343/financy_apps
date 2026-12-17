import { z } from "zod";

export const MoneySchema = z.object({
  mxn: z.number(),
  atoms: z.string().regex(/^-?\d+$/),
});

export type Money = z.infer<typeof MoneySchema>;

const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CreditCardTransactionKindSchema = z.enum([
  "charge",
  "installment_charge",
  "payment",
  "refund",
  "fee",
  "interest",
]);

export type CreditCardTransactionKind = z.infer<typeof CreditCardTransactionKindSchema>;

export const SpeiDetailsSchema = z.object({
  senderBank: z.string().optional(),
  trackingKey: z.string().optional(),
  reference: z.string().optional(),
});

export type SpeiDetails = z.infer<typeof SpeiDetailsSchema>;

export const CreditCardTransactionSchema = z.object({
  operationDate: IsoDateSchema,
  postingDate: IsoDateSchema.nullable(),
  description: z.string(),
  category: z.string().optional(),
  kind: CreditCardTransactionKindSchema,
  amount: MoneySchema,
  installment: z
    .object({
      current: z.number().int().positive(),
      total: z.number().int().positive(),
    })
    .optional(),
  spei: SpeiDetailsSchema.optional(),
});

export type CreditCardTransaction = z.infer<typeof CreditCardTransactionSchema>;

export const InstallmentPlanSchema = z.object({
  purchaseDate: IsoDateSchema,
  description: z.string(),
  originalAmount: MoneySchema,
  monthlyPayment: MoneySchema.nullable(),
  remainingBalance: MoneySchema,
  currentPayment: z.number().int().nonnegative(),
  totalPayments: z.number().int().positive(),
  remainingPayments: z.number().int().nonnegative(),
});

export type InstallmentPlan = z.infer<typeof InstallmentPlanSchema>;

export const CreditCardSummarySchema = z.object({
  previousBalance: MoneySchema,
  regularCharges: MoneySchema,
  installmentCharges: MoneySchema,
  interest: MoneySchema,
  fees: MoneySchema,
  tax: MoneySchema,
  paymentsAndCredits: MoneySchema,
  paymentToAvoidInterest: MoneySchema,
  minimumPayment: MoneySchema,
  deferredBalance: MoneySchema,
  totalDebt: MoneySchema,
  creditLimit: MoneySchema,
  availableCredit: MoneySchema,
});

export type CreditCardSummary = z.infer<typeof CreditCardSummarySchema>;

export const CreditCardReconciliationSchema = z.object({
  ok: z.boolean(),
  chargesDiff: MoneySchema,
  creditsDiff: MoneySchema,
  balanceDiff: MoneySchema,
  warnings: z.array(z.string()),
});

export type CreditCardReconciliation = z.infer<typeof CreditCardReconciliationSchema>;

export const CreditCardStatementSchema = z.object({
  sourceFile: z.string(),
  parserId: z.string(),
  format: z.enum(["legacy", "universal"]),
  productName: z.string(),
  cardLast4: z.string(),
  periodStart: IsoDateSchema,
  periodEnd: IsoDateSchema,
  dueDate: IsoDateSchema,
  summary: CreditCardSummarySchema,
  transactions: z.array(CreditCardTransactionSchema),
  installmentPlans: z.array(InstallmentPlanSchema),
  reconciliation: CreditCardReconciliationSchema,
});

export type CreditCardStatement = z.infer<typeof CreditCardStatementSchema>;

export const CheckingTransactionKindSchema = z.enum(["deposit", "withdrawal", "internal_transfer", "info"]);

export type CheckingTransactionKind = z.infer<typeof CheckingTransactionKindSchema>;

export const CheckingTransactionSchema = z.object({
  date: IsoDateSchema,
  description: z.string(),
  kind: CheckingTransactionKindSchema,
  amount: MoneySchema,
  runningBalance: MoneySchema.nullable(),
  bucket: z.string().optional(),
});

export type CheckingTransaction = z.infer<typeof CheckingTransactionSchema>;

export const CheckingBreakdownSchema = z.object({
  checking: MoneySchema,
  savingsTotal: MoneySchema,
  savingsAvailable: MoneySchema.optional(),
  savingsFrozen: MoneySchema.optional(),
});

export type CheckingBreakdown = z.infer<typeof CheckingBreakdownSchema>;

export const CheckingSummarySchema = z.object({
  openingBalance: MoneySchema,
  totalDeposits: MoneySchema,
  totalWithdrawals: MoneySchema,
  interestEarned: MoneySchema.optional(),
  fees: MoneySchema.optional(),
  closingBalance: MoneySchema,
  depositCount: z.number().int().nonnegative(),
  withdrawalCount: z.number().int().nonnegative(),
  breakdown: CheckingBreakdownSchema.optional(),
});

export type CheckingSummary = z.infer<typeof CheckingSummarySchema>;

export const CheckingReconciliationSchema = z.object({
  ok: z.boolean(),
  depositsDiff: MoneySchema,
  withdrawalsDiff: MoneySchema,
  balanceDiff: MoneySchema,
  warnings: z.array(z.string()),
});

export type CheckingReconciliation = z.infer<typeof CheckingReconciliationSchema>;

export const CheckingStatementSchema = z.object({
  sourceFile: z.string(),
  parserId: z.string(),
  productName: z.string(),
  periodStart: IsoDateSchema,
  periodEnd: IsoDateSchema,
  statementDate: IsoDateSchema,
  summary: CheckingSummarySchema,
  transactions: z.array(CheckingTransactionSchema),
  reconciliation: CheckingReconciliationSchema,
});

export type CheckingStatement = z.infer<typeof CheckingStatementSchema>;

export const CreditCardExportSchema = z.object({
  schemaVersion: z.literal(1),
  bank: z.string(),
  account: z.string(),
  accountType: z.literal("credit_card"),
  currency: z.literal("MXN"),
  generatedAt: z.string(),
  statements: z.array(CreditCardStatementSchema),
});

export type CreditCardExport = z.infer<typeof CreditCardExportSchema>;

export const CheckingExportSchema = z.object({
  schemaVersion: z.literal(1),
  bank: z.string(),
  account: z.string(),
  accountType: z.literal("checking"),
  currency: z.literal("MXN"),
  generatedAt: z.string(),
  statements: z.array(CheckingStatementSchema),
});

export type CheckingExport = z.infer<typeof CheckingExportSchema>;

export type AccountExport = CreditCardExport | CheckingExport;
