# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Code Style & Rules
- **Commit messages are a single line**: an imperative English subject, no body, no trailers.
- Code and comments in English.
- Prefer simple, readable code over clever or overly dense expressions: favor clear names,
  flat control flow with early returns, and small focused functions over long one-liners,
  nested ternaries, or premature abstractions. Readability wins when functional style
  would make the code harder to follow.
- Avoid `as <Type>` type assertions (`as const` is fine) and non-null assertions (`!`).
  Prefer narrowing and type guards, `satisfies`, explicit annotations/generics, or Zod
  validation at external boundaries. If an assertion is unavoidable (e.g.
  `Object.fromEntries` or incomplete third-party types), isolate it in a small helper and
  document why it is safe.
- Functional style where possible: pure functions, expressions, and transformations over
  loops with mutable state, unless it costs meaningful performance.
- Prefer `const`. Use `let` only when it is reasonably necessary and the functional
  alternative would be harder to understand.
- Use modern array methods (`map`, `filter`, `flatMap`, `reduce`, `find`, `findLast`,
  `some`, `every`, `at`, `toSorted`, `toReversed`, `Object.groupBy`, `Map.groupBy`, …)
  over manual loops and index bookkeeping.
- **Personal data never enters the repository.** Real card names, limits, dates, and amounts
  live only in the data/output dirs (ignored by git except `data/*.example.*`; relocated to
  `.work/` via an untracked `mise.local.toml`). Tests, fixtures, and examples use fictional
  values only.

## What this is

`calc-debt`: a small Bun + TypeScript CLI that works out credit card debt from a card's limit and the "available" amount shown in the bank app. Amounts are MXN (formatted with `es-MX`). The terminal UI uses Ink (React).

## Commands

The runtime is Bun 1.4 (pinned in `mise.toml`; run through `mise exec -- …` if `bun` isn't on PATH). There is no build step (`noEmit`; Bun runs `.ts`/`.tsx` directly). No lint script, and `typescript` isn't installed, so there's no typecheck script either.

- Once: `mise run setup` (installs dependencies and creates `$FINANCY_DATA_DIR/cards.json` from `data/cards.example.json` if missing)
- Run: `bun start -- [flags]` or `./bin/calc-debt [flags]` (the launcher resolves symlinks and uses the project's mise Bun version, so it can be linked into `~/.local/bin`)
- Tests: `bun test` · watch: `bun test --watch`
- Single file: `bun test src/lib.test.ts` · by name: `bun test -t "parseAmount"`

## Architecture

- `src/calc_card_left.ts`: entry point. Parses flags with `node:util` `parseArgs`. It runs in **interactive mode** when `--available` is missing or `-i` is passed. Otherwise it prints a static summary. Both paths save the inputs to the session file (see Data below).
- `src/lib.ts`: pure logic and file I/O. Includes `calculate` (current period debt = limit − available − last − pending; total = current + pending), `parseAmount` (accepts `$`, thousands commas and `+`/`-` expressions, tolerates a trailing operator, returns `NaN` when invalid, and takes an `emptyValue` for optional fields), `findCard` (exact id or substring of the name), and loading/saving cards and the session. File paths are default parameters so tests can pass temp-dir paths.
- `src/interactive.tsx`: the Ink `App` form plus `SummaryReport`/`renderSummary` (the same look, rendered statically with `renderToString` for non-interactive output). Field values stay **raw strings** until display, so the session file and form store what the user typed (e.g. `"1200+350"`). The card selector has one extra "Manual limit" option at index `cards.length`, which shows the `limit` field. In the session, `cardId: null` means manual. `runInteractive` resolves to the final form, or to `undefined` if nothing changed, so opening and quitting doesn't overwrite the last run.
- Interactive prefill order: CLI flags override `last-session.json`, unless `--fresh` is passed.
- `src/credit_payment_generator.js`: an unrelated one-off script that prints spreadsheet formulas. Nothing imports it.

## Data

Paths come from two env vars set in `mise.toml` (loaded by `mise activate`, `mise exec`, which `bin/calc-debt` uses, and `mise run`), resolved from the repo root, with the same defaults when unset:

| Variable | Default | Holds |
|---|---|---|
| `FINANCY_DATA_DIR` | `data/` | `cards.json`: the card list (`id`, `name`, `limit`, `openingDate`) |
| `FINANCY_OUTPUT_DIR` | `out/` | `.state/last-session.json`: last values used (local state) |

`data/cards.example.json` is the only versioned data file. The untracked `mise.local.toml` points both variables at `.work/data` and `.work/out` (`.work/` is ignored globally) for the real data.

## Testing

- Tests use the `node:test` and `node:assert/strict` APIs, run by `bun test`, not `bun:test`.
- UI tests render `App` through `src/test-utils.ts`, a hand-written stand-in for ink-testing-library with fake stdin/stdout, `KEYS` escape sequences, `press(...)` and `waitUntilExit()`. Assertions match against the frame with colors stripped. A lone `KEYS.escape` waits 100 ms because of Ink's escape-sequence timeout.
