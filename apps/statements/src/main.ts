#!/usr/bin/env bun

import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { dataDir, outputDir } from "../../../lib/paths.ts";
import { renderHelp, renderReport, type AccountReportItem } from "./format.ts";
import { PARSERS } from "./parsers/index.ts";
import { parseStatement } from "./parsers/types.ts";
import { extractPdf } from "./pdf.ts";
import {
  CheckingExportSchema,
  CreditCardExportSchema,
  type AccountExport,
  type CheckingStatement,
  type CreditCardStatement,
} from "./schema.ts";

const options = {
  bank: { type: "string", short: "b" },
  account: { type: "string", short: "a" },
  "dry-run": { type: "boolean" },
  help: { type: "boolean", short: "h" },
} satisfies ParseArgsConfig["options"];

function showHelp(): void {
  console.log(
    renderHelp({
      inputDir: dataDir("statements"),
      outputDir: outputDir("statements"),
    }),
  );
}

interface AccountTarget {
  bank: string;
  account: string;
  dir: string;
  pdfFiles: string[];
}

async function listSubdirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .toSorted();
}

async function discoverAccounts(
  baseDir: string,
  bankFilter?: string,
  accountFilter?: string,
): Promise<AccountTarget[]> {
  if (!existsSync(baseDir)) {
    return [];
  }

  const banks = bankFilter ? [bankFilter] : await listSubdirs(baseDir);
  const perBank = await Promise.all(
    banks.map(async (bank): Promise<AccountTarget[]> => {
      const bankDir = path.join(baseDir, bank);
      if (!existsSync(bankDir)) {
        throw new Error(`Bank directory not found: ${bankDir}`);
      }
      const accounts = accountFilter ? [accountFilter] : await listSubdirs(bankDir);
      const perAccount = await Promise.all(
        accounts.map(async (account): Promise<AccountTarget | undefined> => {
          const accountDir = path.join(bankDir, account);
          if (!existsSync(accountDir)) {
            throw new Error(`Account directory not found: ${accountDir}`);
          }
          const entries = await readdir(accountDir, { withFileTypes: true });
          const pdfFiles = entries
            .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".pdf"))
            .map((entry) => path.join(accountDir, entry.name))
            .toSorted();

          return pdfFiles.length > 0 ? { bank, account, dir: accountDir, pdfFiles } : undefined;
        }),
      );
      return perAccount.filter((item): item is AccountTarget => item !== undefined);
    }),
  );

  return perBank.flat();
}

interface AccountRunResult {
  target: AccountTarget;
  exportData?: AccountExport;
  outputPath: string;
  parseErrors: { file: string; error: string }[];
  reconciliationFailures: { file: string; warnings: string[] }[];
  parserCounts: Record<string, number>;
}

async function processAccount(target: AccountTarget, outBaseDir: string, dryRun: boolean): Promise<AccountRunResult> {
  const parseErrors: { file: string; error: string }[] = [];
  const parserCounts: Record<string, number> = {};
  const creditStatements: CreditCardStatement[] = [];
  const checkingStatements: CheckingStatement[] = [];
  let detectedType: "credit_card" | "checking" | undefined;

  for (const filePath of target.pdfFiles) {
    const fileName = path.basename(filePath);
    try {
      const pdf = await extractPdf(filePath);
      const parsed = parseStatement(pdf, PARSERS);

      if (detectedType && detectedType !== parsed.accountType) {
        throw new Error(
          `Mixed account types in ${target.bank}/${target.account}: expected ${detectedType}, got ${parsed.accountType}`,
        );
      }
      detectedType = parsed.accountType;
      parserCounts[parsed.parser.id] = (parserCounts[parsed.parser.id] ?? 0) + 1;

      if (parsed.accountType === "credit_card") {
        creditStatements.push(parsed.statement);
      } else {
        checkingStatements.push(parsed.statement);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      parseErrors.push({ file: fileName, error: message });
    }
  }

  const outputPath = path.join(outBaseDir, target.bank, `${target.account}.json`);
  const generatedAt = new Date().toISOString();

  let exportData: AccountExport | undefined;
  let reconciliationFailures: { file: string; warnings: string[] }[] = [];

  if (detectedType === "credit_card") {
    const sorted = creditStatements.toSorted(
      (a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.sourceFile.localeCompare(b.sourceFile),
    );
    exportData = CreditCardExportSchema.parse({
      schemaVersion: 1,
      bank: target.bank,
      account: target.account,
      accountType: "credit_card",
      currency: "MXN",
      generatedAt,
      statements: sorted,
    });
    reconciliationFailures = sorted
      .filter((stmt) => !stmt.reconciliation.ok)
      .map((stmt) => ({ file: stmt.sourceFile, warnings: stmt.reconciliation.warnings }));
  } else if (detectedType === "checking") {
    const sorted = checkingStatements.toSorted(
      (a, b) => a.periodEnd.localeCompare(b.periodEnd) || a.sourceFile.localeCompare(b.sourceFile),
    );
    exportData = CheckingExportSchema.parse({
      schemaVersion: 1,
      bank: target.bank,
      account: target.account,
      accountType: "checking",
      currency: "MXN",
      generatedAt,
      statements: sorted,
    });
    reconciliationFailures = sorted
      .filter((stmt) => !stmt.reconciliation.ok)
      .map((stmt) => ({ file: stmt.sourceFile, warnings: stmt.reconciliation.warnings }));
  }

  if (exportData && !dryRun) {
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(exportData, null, 2)}\n`, "utf8");
  }

  return { target, exportData, outputPath, parseErrors, reconciliationFailures, parserCounts };
}

async function main(): Promise<void> {
  try {
    const { values } = parseArgs({ options });

    if (values.help) {
      showHelp();
      process.exit(0);
    }

    const inputBase = dataDir("statements");
    const outputBase = outputDir("statements");
    const dryRun = values["dry-run"] ?? false;

    const targets = await discoverAccounts(inputBase, values.bank, values.account);
    if (targets.length === 0) {
      console.log(`No statement PDFs found under ${inputBase}`);
      return;
    }

    const reportItems: AccountReportItem[] = await Promise.all(
      targets.map(async (target): Promise<AccountReportItem> => {
        const result = await processAccount(target, outputBase, dryRun);
        const statements = result.exportData?.statements ?? [];
        const first = statements[0]?.periodEnd;
        const last = statements.at(-1)?.periodEnd;

        return {
          bank: target.bank,
          account: target.account,
          totalPdfs: target.pdfFiles.length,
          parsedCount: statements.length,
          reconciledCount: statements.length - result.reconciliationFailures.length,
          ...(first && last ? { periodRange: { first, last } } : {}),
          parserCounts: result.parserCounts,
          ...(result.exportData && !dryRun ? { outputPath: result.outputPath } : {}),
          parseErrors: result.parseErrors,
          reconciliationFailures: result.reconciliationFailures,
        };
      }),
    );

    console.log(renderReport(reportItems, { dryRun }));

    const hasFailures = reportItems.some(
      (item) => item.parseErrors.length > 0 || item.reconciliationFailures.length > 0,
    );
    if (hasFailures) {
      process.exit(1);
    }
  } catch (err) {
    if (err instanceof Error) {
      console.error(`Error: ${err.message}`);
    } else {
      console.error("An unknown error occurred.");
    }
    process.exit(1);
  }
}

await main();
