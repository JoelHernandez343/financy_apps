import { useState, type ReactNode } from "react";
import { render, renderToString, Box, Text, useApp, useInput } from "ink";
import {
  calculate,
  formatMoney,
  FormStateSchema,
  isExpression,
  parseAmount,
  type Card,
  type FormState,
} from "./lib.ts";

type FieldId = "card" | "limit" | "available" | "last" | "pending";
type AmountField = Exclude<FieldId, "card">;
const AMOUNT_FIELDS: AmountField[] = ["limit", "available", "last", "pending"];

export interface InitialValues {
  cardIndex?: number;
  limit?: string;
  available?: string;
  last?: string;
  pending?: string;
  /** When the prefilled values come from the last run. */
  restoredAt?: string;
}

interface EditState {
  values: Record<AmountField, string>;
  /** Caret position in the focused field; null = end of the text. */
  cursor: number | null;
}

const caretPos = (raw: string, cursor: number | null) => Math.min(cursor ?? raw.length, raw.length);

const LABELS: Record<FieldId, string> = {
  card: "Card",
  limit: "Limit",
  available: "Available",
  last: "Last",
  pending: "Pending",
};

/** Value used when the field is left empty (undefined = required). */
const EMPTY_VALUE: Record<AmountField, number | undefined> = {
  limit: undefined,
  available: undefined,
  last: 0,
  pending: 0,
};

const LABEL_WIDTH = 11;
const COLUMN_WIDTH = 18;

/** Parses the typed amounts (empty last/pending count as 0) and works out the debt. */
const summarize = (limit: number, values: Record<Exclude<AmountField, "limit">, string>) =>
  calculate(
    limit,
    parseAmount(values.available, EMPTY_VALUE.available),
    parseAmount(values.last, EMPTY_VALUE.last),
    parseAmount(values.pending, EMPTY_VALUE.pending),
  );

const debtColor = (current: number) => {
  if (!Number.isFinite(current)) return "gray";
  return current > 0 ? "yellow" : "green";
};

const formatDate = (iso: string) => new Date(iso).toLocaleString("es-MX", { dateStyle: "medium", timeStyle: "short" });

function SummaryColumn({ label, last = false, children }: { label: string; last?: boolean; children: ReactNode }) {
  return (
    <Box
      flexDirection="column"
      width={COLUMN_WIDTH}
      paddingX={1}
      borderStyle="single"
      borderColor="gray"
      borderTop={false}
      borderBottom={false}
      borderLeft={false}
      borderRight={!last}
    >
      <Text dimColor>{label}</Text>
      {children}
    </Box>
  );
}

function SummaryTable({
  title,
  limit,
  total,
  current,
}: {
  title: string;
  limit: number;
  total: number;
  current: number;
}) {
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="cyan" alignSelf="flex-start">
      <Box paddingX={1}>
        <Text bold color="cyan">
          {title.toUpperCase()}
        </Text>
      </Box>
      <Box flexDirection="row">
        <SummaryColumn label="Total limit">
          <Text>{formatMoney(limit)}</Text>
        </SummaryColumn>
        <SummaryColumn label="Total debt">
          <Text>{formatMoney(total)}</Text>
        </SummaryColumn>
        <SummaryColumn label="Current debt" last>
          <Text bold color={debtColor(current)}>
            {formatMoney(current)}
          </Text>
        </SummaryColumn>
      </Box>
    </Box>
  );
}

function FieldRow({ id, focused, children }: { id: FieldId; focused: boolean; children: ReactNode }) {
  return (
    <Box>
      <Text color="cyan">{focused ? "❯ " : "  "}</Text>
      <Box width={LABEL_WIDTH}>
        <Text bold={focused} dimColor={!focused}>
          {LABELS[id]}
        </Text>
      </Box>
      {children}
    </Box>
  );
}

/** The typed text, with an inverse caret at `cursor` when the field is focused. */
function TypedText({ raw, cursor }: { raw: string; cursor?: number }) {
  if (cursor === undefined) return <>{raw}</>;
  return (
    <>
      {raw.slice(0, cursor)}
      <Text inverse>{raw[cursor] ?? " "}</Text>
      {raw.slice(cursor + 1)}
    </>
  );
}

/** What follows the typed text: a warning when it's invalid, or the result of a sum. */
function AmountHint({ raw, value }: { raw: string; value: number }) {
  if (raw.trim() !== "" && Number.isNaN(value)) return <Text color="red">{"  invalid number"}</Text>;
  if (raw === "" || !isExpression(raw)) return null;
  return <Text dimColor>{`  = ${formatMoney(value)}`}</Text>;
}

const inputColor = (invalid: boolean, focused: boolean) => {
  if (invalid) return "red";
  return focused ? "white" : undefined;
};

/** `cursor` is the caret position, only passed for the focused field. */
function AmountInput({ field, raw, cursor }: { field: AmountField; raw: string; cursor?: number }) {
  const focused = cursor !== undefined;
  const emptyValue = EMPTY_VALUE[field];
  const value = parseAmount(raw, emptyValue);
  const invalid = raw.trim() !== "" && Number.isNaN(value);
  const placeholder = emptyValue === undefined ? "required" : `empty → ${emptyValue}`;

  return (
    <Text>
      {raw === "" ? (
        <Text>
          {focused && <Text inverse> </Text>}
          <Text dimColor italic>{` ${placeholder}`}</Text>
        </Text>
      ) : (
        <Text color={inputColor(invalid, focused)}>
          <TypedText raw={raw} cursor={cursor} />
        </Text>
      )}
      <AmountHint raw={raw} value={value} />
    </Text>
  );
}

function CardSelect({ options, index, focused }: { options: string[]; index: number; focused: boolean }) {
  const arrowColor = focused ? "cyan" : "gray";
  return (
    <Text>
      <Text color={arrowColor}>{"‹ "}</Text>
      <Text bold color={focused ? "white" : undefined}>
        {options[index]}
      </Text>
      <Text color={arrowColor}>{" ›"}</Text>
      <Text dimColor>{`  ${index + 1}/${options.length}`}</Text>
    </Text>
  );
}

/** A filled-in value, read-only: formatted amount, plus the typed operation when there was one. */
function ReportAmount({ raw, value }: { raw: string; value: number }) {
  return (
    <Text>
      {formatMoney(value)}
      {isExpression(raw) && <Text dimColor>{`  (${raw})`}</Text>}
    </Text>
  );
}

export interface ReportProps {
  title: string;
  limit: number;
  /** Raw values as typed (empty last/pending count as 0). Pass `limit` only for a manual limit. */
  values: { limit?: string; available: string; last: string; pending: string };
}

/** Same look as the interactive form, but static: used for the non-interactive output. */
export function SummaryReport({ title, limit, values }: ReportProps) {
  const summary = summarize(limit, values);
  const fields = AMOUNT_FIELDS.filter((field) => field !== "limit" || values.limit !== undefined);

  return (
    <Box flexDirection="column" paddingTop={1} paddingBottom={1}>
      <SummaryTable title={title} limit={limit} total={summary.totalLiability} current={summary.currentPeriodDebt} />
      <Box flexDirection="column" marginTop={1}>
        {fields.map((id) => {
          const raw = values[id] ?? "";
          return (
            <FieldRow key={id} id={id} focused={false}>
              <ReportAmount raw={raw} value={parseAmount(raw, EMPTY_VALUE[id])} />
            </FieldRow>
          );
        })}
      </Box>
    </Box>
  );
}

/** Colors are kept only when stdout supports them (so piping to a file gives plain text). */
export const renderSummary = (props: ReportProps) => renderToString(<SummaryReport {...props} />);

export function App({ cards, initial }: { cards: Card[]; initial: InitialValues }) {
  const { exit, waitUntilRenderFlush } = useApp();
  const manualIndex = cards.length; // last option = manual limit
  const cardOptions = [...cards.map((c) => c.name), "Manual limit"];

  const [cardIndex, setCardIndex] = useState(initial.cardIndex ?? 0);
  // Text and caret live in one state so each keypress updates both from the latest value
  // (cursor null = end of the text, so moving to another field doesn't need its length).
  const [{ values, cursor }, setEdit] = useState<EditState>({
    values: {
      limit: initial.limit ?? "",
      available: initial.available ?? "",
      last: initial.last ?? "",
      pending: initial.pending ?? "",
    },
    cursor: null,
  });
  const [focus, setFocus] = useState<FieldId>("card");
  // Once quitting, the form is drawn one last time without caret/focus marker (it stays on screen)
  const [done, setDone] = useState(false);
  const focused = (id: FieldId) => !done && focus === id;

  const isManual = cardIndex === manualIndex;
  const fields: FieldId[] = ["card", ...(isManual ? (["limit"] as const) : []), "available", "last", "pending"];
  const focusIdx = Math.max(0, fields.indexOf(focus));

  const moveFocus = (delta: number) => {
    setFocus(fields[(focusIdx + delta + fields.length) % fields.length]);
    setEdit((prev) => ({ ...prev, cursor: null })); // caret at the end of the new field
  };

  const cycleCard = (delta: number) => setCardIndex((i) => (i + delta + cardOptions.length) % cardOptions.length);

  /** Applies an edit to `field` given its text and caret; returns the new text and caret. */
  const editField = (field: AmountField, fn: (raw: string, pos: number) => [string, number | null]) =>
    setEdit((prev) => {
      const raw = prev.values[field];
      const [next, cursor] = fn(raw, caretPos(raw, prev.cursor));
      return { values: { ...prev.values, [field]: next }, cursor };
    });

  // On quit, hand the final form to whoever rendered us (`waitUntilExit()` resolves with it).
  // Nothing changed → `undefined`, so opening and quitting doesn't overwrite the last run.
  const quit = async () => {
    const changed =
      cardIndex !== (initial.cardIndex ?? 0) || AMOUNT_FIELDS.some((f) => values[f] !== (initial[f] ?? ""));
    const form: FormState = { cardId: isManual ? null : cards[cardIndex].id, ...values };
    setDone(true);
    await waitUntilRenderFlush();
    exit(changed ? form : undefined);
  };

  useInput((input, key) => {
    if (done) return;

    if (key.return || key.escape || (key.ctrl && input === "c")) return void quit();

    if (key.upArrow || (key.tab && key.shift)) return moveFocus(-1);
    if (key.downArrow || key.tab) return moveFocus(1);

    if (focus === "card") {
      if (key.leftArrow) return cycleCard(-1);
      if (key.rightArrow) return cycleCard(1);
      // Number keys jump straight to a card (1-9)
      const n = Number(input);
      if (Number.isInteger(n) && n >= 1 && n <= cardOptions.length) setCardIndex(n - 1);
      return;
    }

    // Caret movement
    if (key.leftArrow) return editField(focus, (raw, pos) => [raw, Math.max(0, pos - 1)]);
    if (key.rightArrow) return editField(focus, (raw, pos) => [raw, pos + 1 >= raw.length ? null : pos + 1]);
    if (key.home || (key.ctrl && input === "a")) return editField(focus, (raw) => [raw, 0]);
    if (key.end || (key.ctrl && input === "e")) return editField(focus, (raw) => [raw, null]);

    // Deleting: backspace (0x7f on macOS) removes before the caret, Supr/fn+delete after it
    if (key.ctrl && input === "u") return editField(focus, () => ["", null]);
    if (key.backspace)
      return editField(focus, (raw, pos) => (pos === 0 ? [raw, 0] : [raw.slice(0, pos - 1) + raw.slice(pos), pos - 1]));
    if (key.delete) return editField(focus, (raw, pos) => [raw.slice(0, pos) + raw.slice(pos + 1), pos]);

    const accepted = input.replace(/[^0-9.,+\-$ ]/g, "");
    if (accepted && !key.ctrl && !key.meta)
      editField(focus, (raw, pos) => [raw.slice(0, pos) + accepted + raw.slice(pos), pos + accepted.length]);
  });

  const limit = isManual ? parseAmount(values.limit) : cards[cardIndex].limit;
  const summary = summarize(limit, values);

  return (
    <Box flexDirection="column" paddingTop={1}>
      <SummaryTable
        title={cardOptions[cardIndex]}
        limit={summary.limit}
        total={summary.totalLiability}
        current={summary.currentPeriodDebt}
      />

      <Box flexDirection="column" marginTop={1} marginBottom={1}>
        {fields.map((id) => (
          <FieldRow key={id} id={id} focused={focused(id)}>
            {id === "card" ? (
              <CardSelect options={cardOptions} index={cardIndex} focused={focused(id)} />
            ) : (
              <AmountInput
                field={id}
                raw={values[id]}
                cursor={focused(id) ? caretPos(values[id], cursor) : undefined}
              />
            )}
          </FieldRow>
        ))}
      </Box>

      {initial.restoredAt && (
        <Text dimColor italic>
          Restored last run ({formatDate(initial.restoredAt)}) · use --fresh to start empty
        </Text>
      )}
      <Text dimColor>↑↓/tab move · ←→ change card / move cursor · ctrl+u clear · enter/esc quit · sums: 1200+350</Text>
    </Box>
  );
}

/** Resolves with the final form, or `undefined` when the user didn't change anything. */
export async function runInteractive(cards: Card[], initial: InitialValues = {}): Promise<FormState | undefined> {
  if (!process.stdin.isTTY) {
    console.error("Error: interactive mode needs a TTY. Pass --available/--last/--pending to run non-interactively.");
    process.exit(1);
  }
  // Ctrl+C is handled by the form so it also returns the values
  const { waitUntilExit } = render(<App cards={cards} initial={initial} />, { exitOnCtrlC: false });
  // waitUntilExit() resolves with whatever exit() was given: the form, or undefined when nothing changed
  return FormStateSchema.safeParse(await waitUntilExit()).data;
}
