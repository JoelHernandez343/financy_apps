import type { ExtractedPdf } from "../pdf.ts";
import type { CheckingStatement, CreditCardStatement } from "../schema.ts";

export interface CreditCardStatementParser {
  readonly id: string;
  readonly bank: string;
  readonly accountType: "credit_card";
  matches(pdf: ExtractedPdf): boolean;
  parse(pdf: ExtractedPdf): CreditCardStatement;
}

export interface CheckingStatementParser {
  readonly id: string;
  readonly bank: string;
  readonly accountType: "checking";
  matches(pdf: ExtractedPdf): boolean;
  parse(pdf: ExtractedPdf): CheckingStatement;
}

export type StatementParser = CreditCardStatementParser | CheckingStatementParser;

export type ParsedStatement =
  | { accountType: "credit_card"; parser: CreditCardStatementParser; statement: CreditCardStatement }
  | { accountType: "checking"; parser: CheckingStatementParser; statement: CheckingStatement };

/** Find the single parser whose content signature matches `pdf`. Throws on 0 or >1 matches. */
export function detectParser(pdf: ExtractedPdf, parsers: readonly StatementParser[]): StatementParser {
  const matches = parsers.filter((parser) => parser.matches(pdf));
  if (matches.length === 0) {
    throw new Error(`No parser matched "${pdf.sourceFile}"`);
  }
  if (matches.length > 1) {
    const ids = matches.map((parser) => parser.id).join(", ");
    throw new Error(`Ambiguous parser match for "${pdf.sourceFile}": ${ids}`);
  }
  const [matched] = matches;
  if (!matched) {
    throw new Error(`No parser matched "${pdf.sourceFile}"`);
  }
  return matched;
}

export function parseStatement(pdf: ExtractedPdf, parsers: readonly StatementParser[]): ParsedStatement {
  const parser = detectParser(pdf, parsers);
  if (parser.accountType === "credit_card") {
    return { accountType: "credit_card", parser, statement: parser.parse(pdf) };
  }
  return { accountType: "checking", parser, statement: parser.parse(pdf) };
}
