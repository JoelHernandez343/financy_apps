# Financy Tools

Small personal finance apps: tools, analyses, and repeatable scenarios. Each one lives in [`apps/`](apps/) and runs as a [mise](https://mise.jdx.dev) task on Bun + TypeScript. Amounts are in MXN.

## Getting started

Requirements: [mise](https://mise.jdx.dev). It installs the pinned Bun version.

```sh
mise run setup   # once: tools, dependencies, git hooks, and your data files from the examples
mise tasks       # list every task
```

| Task                           | What it does                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mise run setup`               | Install tools and dependencies, enable the git hooks (`check` runs before every push), and create any missing data file from `data/**/*.example.*` |
| `mise run check`               | Formatting, type check, lint, then unit tests. Runs before every push                                                                              |
| `mise run lint`                | Lint with oxlint (rules in `.oxlintrc.json`)                                                                                                       |
| `mise run fmt` / `fmt:check`   | Format every file with `bun fmt` (Prettier rules in `.prettierrc.json`), or only check                                                             |
| `mise run typecheck`           | Type check only (`bun check`)                                                                                                                      |
| `mise run test` / `test:watch` | Unit tests (`bun test`), once or in watch mode                                                                                                     |
| `mise run card-debt`           | [Credit card debt calculator](#card-debt)                                                                                                          |
| `mise run statements`          | [Bank statements extractor](#statements) (PDFs to reconciled JSON)                                                                                 |
| `mise run payment-formulas`    | [Credit payment formulas](#payment-formulas) for the balance workbook                                                                              |

Pass a task's own arguments after `--`, for example `mise run card-debt -- --help` or `mise run test -- -t parseAmount`.

## Apps

### Card debt

Works out how much you owe on a credit card from its limit and the "available" amount shown in your bank app, minus the last period's debt and pending installments.

![The card debt calculator in interactive mode](docs/images/card_debt.png)

```sh
mise run card-debt                        # interactive form, prefilled with your last run
mise run card-debt -- -s                  # list your cards
mise run card-debt -- -c gold -a 25000    # one-shot summary for a card
mise run card-debt -- -l 30000 -a "26,500" -d "1200+30"
```

Amounts accept `$`, thousands separators, and sums or subtractions (`1200+350-100`). Run `mise run card-debt -- --help` for every flag.

Your cards live in `cards.json` (see [`data/card_debt/cards.example.json`](data/card_debt/cards.example.json)):

```json
[{ "id": 0, "name": "acme basic", "limit": 15000, "openingDate": "2024-01-15" }]
```

### Statements

Extracts bank statement PDFs into normalized, mathematically reconciled JSON files (one per account), with amounts in both MXN and integer atoms (`1 MXN = 10,000 atoms`). Parsers are selected automatically from each PDF's content, supporting Banamex (credit legacy/universal and MiCuenta checking) and Nu (credit legacy/universal and Cuenta Nu checking).

![The statements extractor summary card and account tree](docs/images/statements.png)

```sh
mise run statements                          # extract every bank/account under data/statements/
mise run statements -- -b banamex            # only one bank
mise run statements -- -b nu -a credit       # only one account
mise run statements -- --dry-run             # parse and check reconciliation without writing JSON
```

Place decrypted PDFs under `data/statements/<bank>/<account>/*.pdf` (or your `FINANCY_DATA_DIR` override); exports are written to `out/statements/<bank>/<account>.json`. Run `mise run statements -- --help` for every flag.

### Payment formulas

Prints the "Credit Payment" formulas of the balance workbook, ready to paste after its last filled row. Each payment date sums the debt of 3 cards (`=-debt!$N193 - debt!$N194 - debt!$N195`). The first row and the cards per payment are constants at the top of [`credit_payment_generator.ts`](apps/payment_formulas/credit_payment_generator.ts).

Temporary: it will be deprecated once another tool replaces the workbook.

## Your data

Personal data never enters the repository. Each app reads its inputs from `data/<app>/` and writes its outputs and local state to `out/<app>/`. Both folders are ignored by git, except the `*.example.*` files.

To keep your data somewhere else, point the variables at another folder in `mise.local.toml` (ignored by git):

```toml
[env]
FINANCY_DATA_DIR = "{{config_root}}/.work/data"
FINANCY_OUTPUT_DIR = "{{config_root}}/.work/out"
```

| Variable             | Default | Holds                                                              |
| -------------------- | ------- | ------------------------------------------------------------------ |
| `FINANCY_DATA_DIR`   | `data/` | Inputs, e.g. `card_debt/cards.json`                                |
| `FINANCY_OUTPUT_DIR` | `out/`  | Outputs and local state, e.g. `card_debt/.state/last-session.json` |

## Adding an app

1. Create `apps/<name>/`.
2. Put example inputs in `data/<name>/*.example.*`.
3. Read paths with `dataDir("<name>")` and `outputDir("<name>")` from [`lib/paths.ts`](lib/paths.ts).
4. Add a `<name>` task to `mise.toml`.

## License

[MIT](LICENSE)
