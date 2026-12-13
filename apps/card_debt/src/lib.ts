import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { dataDir, outputDir } from "../../../lib/paths.ts";

const CardSchema = z.object({
  id: z.union([z.number(), z.string()]),
  name: z.string(),
  limit: z.number(),
});
export type Card = z.infer<typeof CardSchema>;

export interface Summary {
  limit: number;
  available: number;
  lastDebt: number;
  installments: number;
  currentPeriodDebt: number;
  totalLiability: number;
}

export const cardsPath = () => path.join(dataDir("card_debt"), "cards.json");

/** Last values used, restored when the interactive mode opens. Local state, not an input. */
const sessionPath = () => path.join(outputDir("card_debt"), ".state", "last-session.json");

// File paths are parameters (with the real location as default) so tests can use a temp dir.

export function loadCards(file = cardsPath()): Card[] {
  if (!fs.existsSync(file)) return [];

  try {
    const result = z.array(CardSchema).safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (result.success) return result.data;
    console.error(`Error: cards.json has an unexpected shape.\n${z.prettifyError(result.error)}`);
    return [];
  } catch {
    console.error("Error: cards.json is not a valid JSON file.");
    return [];
  }
}

const SessionSchema = z.object({
  /** null means "Manual limit". */
  cardId: CardSchema.shape.id.nullable(),
  limit: z.string(),
  available: z.string(),
  last: z.string(),
  pending: z.string(),
  savedAt: z.string(),
});
export type Session = z.infer<typeof SessionSchema>;

/** The session without its timestamp: what the interactive form returns and saveSession stores. */
export const FormStateSchema = SessionSchema.omit({ savedAt: true });
export type FormState = z.infer<typeof FormStateSchema>;

export function loadSession(file = sessionPath()): Session | undefined {
  try {
    return SessionSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf8"))).data;
  } catch {
    return undefined; // missing or corrupted (or a different shape): just start empty
  }
}

export function saveSession(session: FormState, file = sessionPath()): void {
  try {
    const data: Session = { ...session, savedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
  } catch {
    // Not being able to remember the session should never break the calculator
  }
}

/** Finds a card by exact id or loose (substring) name match. */
export function findCard(cards: Card[], search: string): Card | undefined {
  const s = search.toLowerCase();
  return cards.find((c) => c.id.toString().toLowerCase() === s || c.name.toLowerCase().includes(s));
}

/**
 * Parses an amount typed by the user. Accepts "$", thousands separators and
 * simple sums/subtractions, e.g. "1,200 + 350.50 - 100".
 * Empty input resolves to `emptyValue` (undefined means "required").
 * Returns NaN when the input is invalid.
 */
export function parseAmount(raw: string, emptyValue?: number): number {
  // A trailing operator ("1200+") is tolerated so the value doesn't flicker to invalid while typing.
  const cleaned = raw.replace(/[\s$,]/g, "").replace(/(\d|\.)[+-]$/, "$1");
  if (cleaned === "") return emptyValue ?? NaN;
  const num = String.raw`(?:\d+\.?\d*|\.\d+)`;
  if (!new RegExp(`^[+-]?${num}([+-]${num})*$`).test(cleaned)) return NaN;

  const terms = cleaned.match(/[+-]?[^+-]+/g) ?? [];
  return terms.reduce((sum, t) => sum + Number(t), 0);
}

/** True when the raw input contains an operation (so it's worth showing the result). */
export function isExpression(raw: string): boolean {
  return /\d\s*[+-]/.test(raw.replace(/[\s$,]/g, ""));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculate(limit: number, available: number, lastDebt: number, installments: number): Summary {
  const currentPeriodDebt = round2(limit - available - lastDebt - installments);
  const totalLiability = round2(currentPeriodDebt + installments);
  return { limit, available, lastDebt, installments, currentPeriodDebt, totalLiability };
}

const moneyFormatter = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });

export function formatMoney(n: number): string {
  return Number.isFinite(n) ? moneyFormatter.format(n) : "—";
}
