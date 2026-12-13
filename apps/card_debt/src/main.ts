#!/usr/bin/env bun

import { parseArgs, type ParseArgsConfig } from "node:util";
import {
  cardsPath,
  findCard,
  loadCards,
  loadSession,
  parseAmount,
  saveSession,
  type Card,
  type Session,
} from "./lib.ts";

const options = {
  card: { type: "string", short: "c" },
  limit: { type: "string", short: "l" },
  available: { type: "string", short: "a" },
  last: { type: "string", short: "d" },
  pending: { type: "string", short: "p" },
  list: { type: "boolean", short: "s" },
  interactive: { type: "boolean", short: "i" },
  fresh: { type: "boolean", short: "f" },
  help: { type: "boolean", short: "h" },
} satisfies ParseArgsConfig["options"];

type Values = ReturnType<typeof parseArgs<{ options: typeof options }>>["values"];

function showHelp(): void {
  console.log(`
Credit Card Utility CLI
Usage: mise run card-debt -- [options]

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

/** Which card the interactive form starts on: -c, then -l (manual), then the last run's card. */
function initialCardIndex(cards: Card[], values: Values, session: Session | undefined): number | undefined {
  const manualIndex = cards.length; // "Manual limit" option
  if (values.card) {
    const card = findCard(cards, values.card);
    return card ? cards.indexOf(card) : undefined;
  }
  if (values.limit) return manualIndex;
  if (!session) return undefined;
  if (session.cardId === null) return manualIndex;
  const index = cards.findIndex((c) => c.id === session.cardId);
  return index === -1 ? undefined : index; // the saved card may no longer exist in cards.json
}

/** The limit for a one-shot run: from -c (a card) or -l (manual). Exits with an error otherwise. */
function resolveLimit(cards: Card[], values: Values): { limit: number; cardName: string; cardId: Card["id"] | null } {
  if (values.card) {
    const card = findCard(cards, values.card);
    if (!card) {
      console.error(`Error: Card matching "${values.card}" not found in ${cardsPath()}`);
      process.exit(1);
    }
    return { limit: card.limit, cardName: card.name, cardId: card.id };
  }
  if (values.limit) return { limit: parseAmount(values.limit), cardName: "Manual limit", cardId: null };

  console.error("Error: Missing limit. Use --card (-c), --limit (-l), or --list (-s).");
  process.exit(1);
}

async function main(): Promise<void> {
  try {
    const { values } = parseArgs({ options });
    const cards = loadCards();

    if (values.help) {
      showHelp();
      process.exit(0);
    }

    if (values.list) {
      if (cards.length === 0) {
        console.log(`No cards found in ${cardsPath()}. Run \`mise run setup\` to create it from the example.`);
      } else {
        console.log("\n--- AVAILABLE CARDS ---");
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
      const form = await runInteractive(cards, {
        cardIndex: initialCardIndex(cards, values, session),
        limit: values.limit ?? session?.limit,
        available: values.available ?? session?.available,
        last: values.last ?? session?.last,
        pending: values.pending ?? session?.pending,
        restoredAt: session?.savedAt,
      });
      if (form) saveSession(form);
      return;
    }

    const { limit, cardName, cardId } = resolveLimit(cards, values);
    const available = parseAmount(values.available);
    const lastDebt = parseAmount(values.last ?? "", 0);
    const installments = parseAmount(values.pending ?? "", 0);

    if ([limit, available, lastDebt, installments].some(Number.isNaN)) {
      throw new Error("All numeric values must be valid numbers.");
    }

    saveSession({
      cardId,
      limit: cardId === null ? (values.limit ?? "") : "", // as typed, like the interactive form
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
