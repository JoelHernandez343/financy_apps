#!/usr/bin/env bun

import { parseArgs } from "node:util";
import { cardsPath, findCard, loadCards, loadSession, parseAmount, saveSession } from "./lib.ts";

const options = {
  card: { type: "string" as const, short: "c" },
  limit: { type: "string" as const, short: "l" },
  available: { type: "string" as const, short: "a" },
  last: { type: "string" as const, short: "d" },
  pending: { type: "string" as const, short: "p" },
  list: { type: "boolean" as const, short: "s" },
  interactive: { type: "boolean" as const, short: "i" },
  fresh: { type: "boolean" as const, short: "f" },
  help: { type: "boolean" as const, short: "h" },
};

function showHelp(): void {
  console.log(`
Credit Card Utility CLI
Usage: mise run balance -- [options]

Runs in interactive mode when --available is missing (or with -i).
The interactive form opens with the values of the last run; any flag passed
overrides them.

Options:
  -i, --interactive      Force interactive mode.
  -f, --fresh            Interactive mode with an empty form (ignores the last run).
  -s, --list             List all card names and limits in cards.json.
  -c, --card <name|id>   Search for card limit in cards.json by loose name or exact id.
  -l, --limit <num>      Manual limit input (overrides -c).
  -a, --available <num>  Current available limit shown in your bank app.
  -d, --last <num>       Last period's debt (already billed/paid). Defaults to 0.
  -p, --pending <num>    Total pending installments (future debt). Defaults to 0.
  -h, --help             Show this help menu.
  `);
}

async function main(): Promise<void> {
  try {
    const { values } = parseArgs({ options });
    const cards = loadCards();

    // Check for Help Flag
    if (values.help) {
      showHelp();
      process.exit(0);
    }

    // Check for List Flag
    if (values.list) {
      if (cards.length === 0) {
        console.log(`No cards found in ${cardsPath()}. Run \`mise run setup\` to create it from the example.`);
      } else {
        console.log("\n--- AVAILABLE CARDS ---");
        // Adjusted spacing for ID if it gets a bit longer
        console.log("ID".padEnd(8), "NAME".padEnd(20), "LIMIT");
        console.log("-".repeat(44));
        cards.forEach((c) => {
          console.log(c.id.toString().padEnd(8), c.name.padEnd(20), `$${c.limit.toLocaleString()}`);
        });
        console.log("");
      }
      process.exit(0);
    }

    // Interactive mode: forced with -i, or when the data needed to calculate is missing
    if (values.interactive || values.available === undefined) {
      const { runInteractive } = await import("./interactive.tsx");
      const session = values.fresh ? undefined : loadSession();
      const manualIndex = cards.length; // "Manual limit" option

      let cardIndex: number | undefined;
      if (values.card) {
        const card = findCard(cards, values.card);
        if (card) cardIndex = cards.indexOf(card);
      } else if (values.limit) {
        cardIndex = manualIndex;
      } else if (session) {
        const idx = session.cardId === null ? manualIndex : cards.findIndex((c) => c.id === session.cardId);
        if (idx !== -1) cardIndex = idx; // the saved card may no longer exist in cards.json
      }

      const form = await runInteractive(cards, {
        cardIndex,
        limit: values.limit ?? session?.limit,
        available: values.available ?? session?.available,
        last: values.last ?? session?.last,
        pending: values.pending ?? session?.pending,
        restoredAt: session?.savedAt,
      });
      if (form) saveSession(form);
      return;
    }

    let limit = 0;
    let cardName = "Manual limit";
    let cardId: string | number | null = null;

    // Logic to determine the Limit
    if (values.card) {
      const card = findCard(cards, values.card);

      if (!card) {
        console.error(`Error: Card matching "${values.card}" not found in ${cardsPath()}`);
        process.exit(1);
      }
      limit = card.limit;
      cardName = card.name;
      cardId = card.id;
    } else if (values.limit) {
      limit = parseAmount(values.limit);
    } else {
      console.error("Error: Missing limit. Use --card (-c), --limit (-l), or --list (-s).");
      process.exit(1);
    }

    const available = parseAmount(values.available);
    const lastDebt = parseAmount(values.last ?? "", 0);
    const installments = parseAmount(values.pending ?? "", 0);

    if ([limit, available, lastDebt, installments].some(isNaN)) {
      throw new Error("All numeric values must be valid numbers.");
    }

    saveSession({
      cardId,
      limit: cardId === null ? String(limit) : "",
      available: values.available,
      last: values.last ?? "",
      pending: values.pending ?? "",
    });

    // Same look as the interactive mode
    const { renderSummary } = await import("./interactive.tsx");
    console.log(
      renderSummary({
        title: cardName,
        limit,
        values: {
          limit: cardId === null ? values.limit : undefined,
          available: values.available,
          last: values.last ?? "",
          pending: values.pending ?? "",
        },
      }),
    );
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
