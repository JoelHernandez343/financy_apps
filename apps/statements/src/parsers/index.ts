import { banamexCheckingParser } from "./banamex/checking.ts";
import { banamexCreditLegacyParser } from "./banamex/credit-legacy.ts";
import { banamexCreditUniversalParser } from "./banamex/credit-universal.ts";
import { nuCheckingParser } from "./nu/checking.ts";
import { nuCreditLegacyParser } from "./nu/credit-legacy.ts";
import { nuCreditUniversalParser } from "./nu/credit-universal.ts";
import type { StatementParser } from "./types.ts";

/**
 * All registered statement parsers. Detection is strictly content-based via each parser's `matches(pdf)`.
 * Add new banks (e.g. Nu, Amex) by adding their parser module and registering it here.
 */
export const PARSERS: readonly StatementParser[] = [
  banamexCreditLegacyParser,
  banamexCreditUniversalParser,
  banamexCheckingParser,
  nuCreditLegacyParser,
  nuCreditUniversalParser,
  nuCheckingParser,
];
