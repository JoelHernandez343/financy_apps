import type { Money } from "./schema.ts";

const ATOMS_PER_MXN = 10_000n;
const ATOMS_PER_CENT = 100n;

/** Convert integer atoms (1 MXN = 10,000 atoms) to the dual `{ mxn, atoms }` representation. */
export function atomsToMoney(atoms: bigint): Money {
  return {
    mxn: Number(atoms) / Number(ATOMS_PER_MXN),
    atoms: atoms.toString(),
  };
}

export const ZERO_MONEY: Money = atomsToMoney(0n);

/**
 * Parse a formatted MXN string into exact integer atoms without floating-point math.
 * Accepts leading `+`/`-`, trailing `-` (legacy Citibanamex credits), `$`, spaces, and `,`.
 */
export function parseMxnToAtoms(raw: string): bigint {
  const cleaned = raw.replaceAll("$", "").replaceAll(",", "").replaceAll(" ", "").trim();
  if (!cleaned) {
    throw new Error(`Invalid MXN amount: "${raw}"`);
  }

  const trailingNegative = cleaned.endsWith("-");
  const leadingNegative = cleaned.startsWith("-");
  const leadingPositive = cleaned.startsWith("+");

  if (trailingNegative && (leadingNegative || leadingPositive)) {
    throw new Error(`Invalid MXN amount: "${raw}"`);
  }

  const unsigned = trailingNegative
    ? cleaned.slice(0, -1)
    : leadingNegative || leadingPositive
      ? cleaned.slice(1)
      : cleaned;

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(unsigned);
  if (!match) {
    throw new Error(`Invalid MXN amount: "${raw}"`);
  }

  const wholePart = match[1] ?? "0";
  const fracPart = (match[2] ?? "").padEnd(2, "0");
  const cents = BigInt(wholePart) * 100n + BigInt(fracPart);
  const atoms = cents * ATOMS_PER_CENT;
  const isNegative = leadingNegative || trailingNegative;

  return isNegative && atoms !== 0n ? -atoms : atoms;
}

export function parseMxn(raw: string): Money {
  return atomsToMoney(parseMxnToAtoms(raw));
}

export function moneyToAtoms(money: Money): bigint {
  return BigInt(money.atoms);
}

export function negateMoney(money: Money): Money {
  return atomsToMoney(-moneyToAtoms(money));
}

export function absMoney(money: Money): Money {
  const atoms = moneyToAtoms(money);
  return atomsToMoney(atoms < 0n ? -atoms : atoms);
}

export function sumAtoms(values: readonly Money[]): bigint {
  return values.reduce((total, value) => total + moneyToAtoms(value), 0n);
}
