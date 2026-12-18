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
- Build arrays declaratively (`map`, `filter`, `flatMap`, `find`, `findLast`, `some`, `every`,
  `at`, `toSorted`, `toReversed`, `Object.groupBy`, `Map.groupBy`, and conditional spreads
  `[...(cond ? [x] : [])]`) instead of `const out = []; for (...) out.push(...)` or mutable
  counters. Keep `for` loops only when state genuinely carries across iterations (parsers/scanners,
  hot numeric/buffer loops) or when a `reduce` would be harder to read.
- Before finishing or committing, do a quick style pass over your diff to replace avoidable
  `for` + `.push()` loops and mutable accumulators with simpler declarative expressions.
- **Personal data never enters the repository.** Real card names, limits, dates, and amounts
  live only in the data/output dirs (ignored by git except `data/**/*.example.*`; relocated to
  `.work/` via an untracked `mise.local.toml`). Tests, fixtures, and examples use fictional
  values only.

## What this is

`financy_tools`: a monorepo of small personal finance apps: tools, analyses, and repeatable scenarios, all on Bun + TypeScript. Amounts are MXN (formatted with `es-MX`). There are no workspaces: one `package.json`, one `mise.toml`, one test run.

```
apps/<name>/         one folder per app; its tasks in mise.toml are named after it
lib/                 code shared by several apps (only once it is really repeated)
data/<name>/         example inputs (*.example.*), the only versioned data
```

## Commands

Everything runs through mise tasks (`mise tasks` lists them); there are no `package.json` scripts. The runtime is Bun 1.4, pinned in `mise.toml`. There is no build step (`noEmit`; Bun runs `.ts`/`.tsx` directly). Type checking uses `bun check` (built into Bun, reads `tsconfig.json`; `typescript` isn't installed).

- Once: `mise run setup` (installs tools and dependencies, enables the git hooks in `.githooks/` with `core.hooksPath`, and creates each missing `$FINANCY_DATA_DIR/<app>/<file>` from `data/<app>/<file>.example.*`)
- Format: `mise run fmt` · check only: `mise run fmt:check`. `bun fmt` formats natively with Prettier's output and reads `.prettierrc.json` (`printWidth: 120`, otherwise Prettier defaults) and `.prettierignore` (which keeps it out of `.work/` and `out/`); the Prettier extension in VS Code reads the same files.
- Lint: `mise run lint` (oxlint, type-aware through `oxlint-tsgolint`). `.oxlintrc.json` enforces the style rules above that a linter can check: no `as`/`!`/`any` (`as const` is allowed), `prefer-const`/`no-var`, and `toSorted`/`toReversed` over `sort`/`reverse`, plus oxlint's default correctness rules. An unavoidable assertion takes an `// oxlint-disable-next-line <rules>` comment that says why. Global gitignore isn't read, so `ignorePatterns` excludes `.work/` and `out/`. If `bun lint` ships (oxlint-compatible), only the task's command should change.
- Types: `mise run typecheck` · everything: `mise run check` (format check, type check, lint, then tests). The pre-push hook runs `mise run check` (skip once with `git push --no-verify`).
- Tests: `mise run test` · watch: `mise run test:watch`. Extra arguments go to `bun test`: `mise run test -- apps/card_debt/tests/lib.test.ts`, `mise run test -- -t "parseAmount"`
- Apps: `mise run card-debt -- [flags]`, `mise run payment-formulas`
- Always put a task's own arguments after `--`: without it mise answers `-h/--help` itself (anywhere in the arguments) instead of passing it on.

To add an app: create `apps/<name>/`, put example inputs in `data/<name>/*.example.*`, read paths with `dataDir("<name>")`/`outputDir("<name>")` from `lib/paths.ts`, and add a `<name>` task (plus `<name>:…` subtasks if needed) to `mise.toml`.

## Data

`lib/paths.ts` resolves two env vars set in `mise.toml` (loaded by `mise activate`, `mise exec`, and `mise run`) from the repo root, with the same defaults when unset, and gives each app its own subfolder:

| Variable             | Default | Holds                                                                      |
| -------------------- | ------- | -------------------------------------------------------------------------- |
| `FINANCY_DATA_DIR`   | `data/` | user inputs, e.g. `card_debt/cards.json`                                   |
| `FINANCY_OUTPUT_DIR` | `out/`  | generated files and local state, e.g. `card_debt/.state/last-session.json` |

Only `data/**/*.example.*` is versioned. The untracked `mise.local.toml` points both variables at `.work/data` and `.work/out` (`.work/` is ignored globally) for the real data.

## Apps

### card-debt (`apps/card_debt/`)

Code in `src/`, tests (and their `test-utils.ts`) in `tests/`.

Works out credit card debt from a card's limit and the "available" amount shown in the bank app. The terminal UI uses Ink (React). Run it with `mise run card-debt -- [flags]`.

- `main.ts`: entry point. Parses flags with `node:util` `parseArgs`. It runs in **interactive mode** when `--available` is missing or `-i` is passed. Otherwise it prints a static summary. Both paths save the inputs to the session file.
- `lib.ts`: pure logic and file I/O. Includes `calculate` (current period debt = limit − available − last − pending; total = current + pending), `parseAmount` (accepts `$`, thousands commas and `+`/`-` expressions, tolerates a trailing operator, returns `NaN` when invalid, and takes an `emptyValue` for optional fields), `findCard` (exact id or substring of the name), and loading/saving cards and the session (validated with Zod schemas, from which `Card`, `Session` and `FormState` (the session without `savedAt`) are inferred). File paths are default parameters so tests can pass temp-dir paths.
- `interactive.tsx`: the Ink `App` form plus `SummaryReport`/`renderSummary` (the same look, rendered statically with `renderToString` for non-interactive output). Field values stay **raw strings** until display, so the session file and form store what the user typed (e.g. `"1200+350"`). The card selector has one extra "Manual limit" option at index `cards.length`, which shows the `limit` field. In the session, `cardId: null` means manual. `runInteractive` resolves to the final form, or to `undefined` if nothing changed, so opening and quitting doesn't overwrite the last run.
- Interactive prefill order: CLI flags override `last-session.json`, unless `--fresh` is passed. `--fresh` doesn't stop the run from saving a new session.
- Data: `cards.json` (`id`, `name`, `limit`, `openingDate`) in `$FINANCY_DATA_DIR/card_debt/`; the session in `$FINANCY_OUTPUT_DIR/card_debt/.state/`.

### statements (`apps/statements/`)

Code in `src/`, tests in `tests/`.

Extracts bank statement PDFs into normalized, mathematically reconciled JSON files (`$FINANCY_OUTPUT_DIR/statements/<bank>/<account>.json`) with dual `{ mxn, atoms }` amounts (`1 MXN = 10,000 atoms`). Run it with `mise run statements -- [flags]`.

- `pdf.ts`: extracts positioned text items and visual lines from PDFs via `pdfjs-dist`.
- `parsers/`: content-based parser registry (`types.ts`, `index.ts`, shared `dates.ts`). Each parser implements `matches(pdf)` and `parse(pdf)`; `detectParser` requires an exact single match. Includes Banamex (`credit-legacy`, `credit-universal`, `checking`) and Nu (`credit-legacy`, `credit-universal`, `checking`).
- `schema.ts`, `money.ts`: Zod schemas for credit card and checking exports, plus exact `bigint` atom math.
- `main.ts`, `format.ts`: CLI entry point (`-b/--bank`, `-a/--account`, `--dry-run`, `-h/--help`) and plain ANSI card + tree formatting (shared `renderCard` helper).
- Data: decrypted PDFs in `$FINANCY_DATA_DIR/statements/<bank>/<account>/*.pdf`; JSON exports in `$FINANCY_OUTPUT_DIR/statements/<bank>/<account>.json`.

### payment-formulas (`apps/payment_formulas/`)

`credit_payment_generator.ts`: prints the "Credit Payment" formulas (column F of the `balance` sheet in the old `balance.xlsx` workbook) to paste after its last filled row. Each payment date sums 3 consecutive rows of the `debt` sheet's `subtotal_debt` column (`N`), since cards are paid 3 + 3 per period. The first row and count are constants in the file (no arguments): update `FIRST_DEBT_ROW` when the sheet grows or `CARDS_PER_PAYMENT` if the grouping changes.

## Testing

- Tests use `bun:test` (`describe`, `it`, `it.each`, `expect`), run by `bun test`. Types come from `@types/bun` (`"types": ["bun"]` in `tsconfig.json`).
- UI tests render `App` through `apps/card_debt/tests/test-utils.ts`, a hand-written stand-in for ink-testing-library with fake stdin/stdout, `KEYS` escape sequences, `press(...)` and `waitUntilExit()`. Assertions match against the frame with colors stripped. A lone `KEYS.escape` waits 100 ms because of Ink's escape-sequence timeout.
