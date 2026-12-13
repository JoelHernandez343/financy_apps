import * as path from "node:path";

/**
 * Where each app keeps its personal data. Both folders are relative to the repo root and
 * ignored by git (except the examples in data/); mise.local.toml usually points them at .work/.
 * Each app gets its own subfolder, e.g. dataDir("card_debt") → data/card_debt.
 */
const ROOT = path.join(import.meta.dirname, "..");

/** User inputs: FINANCY_DATA_DIR, default data/. */
export const dataDir = (app: string) => path.resolve(ROOT, process.env.FINANCY_DATA_DIR || "data", app);

/** Generated files and local state: FINANCY_OUTPUT_DIR, default out/. */
export const outputDir = (app: string) => path.resolve(ROOT, process.env.FINANCY_OUTPUT_DIR || "out", app);
