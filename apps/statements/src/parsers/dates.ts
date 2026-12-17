const SPANISH_MONTHS: Record<string, number> = {
  ene: 1,
  enero: 1,
  feb: 2,
  febrero: 2,
  mar: 3,
  marzo: 3,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  junio: 6,
  jul: 7,
  julio: 7,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  septiembre: 9,
  oct: 10,
  octubre: 10,
  nov: 11,
  noviembre: 11,
  dic: 12,
  diciembre: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseSpanishMonth(token: string): number {
  const normalized = token.toLowerCase().replaceAll(".", "").trim();
  const month = SPANISH_MONTHS[normalized];
  if (!month) {
    throw new Error(`Unknown Spanish month: "${token}"`);
  }
  return month;
}

/** Parse dates like `03-dic-2026`, `4-nov-2026`, `07/NOV/2026`, `23 mayo, 2024`, `03 de mayo de 2024`. */
export function parseSpanishDate(raw: string): string {
  const cleaned = raw.replaceAll(",", "").trim();

  // DD-MMM-YYYY or DD/MMM/YYYY
  const hyphenOrSlash = /^(\d{1,2})[-/]([a-záéíóú]+)[-/](\d{4})$/i.exec(cleaned);
  if (hyphenOrSlash) {
    const day = Number(hyphenOrSlash[1]);
    const month = parseSpanishMonth(hyphenOrSlash[2] ?? "");
    const year = Number(hyphenOrSlash[3]);
    return formatIsoDate(year, month, day);
  }

  // "03 de mayo de 2024" or "23 mayo 2024"
  const longForm = /^(\d{1,2})\s+(?:de\s+)?([a-záéíóú]+)\s+(?:de\s+)?(\d{4})$/i.exec(cleaned);
  if (longForm) {
    const day = Number(longForm[1]);
    const month = parseSpanishMonth(longForm[2] ?? "");
    const year = Number(longForm[3]);
    return formatIsoDate(year, month, day);
  }

  throw new Error(`Unsupported Spanish date format: "${raw}"`);
}

/**
 * Resolve a yearless date (e.g. `Abr 4` or `13 NOV`) within a known statement period `[periodStart, periodEnd]`.
 * Handles year boundaries (e.g. Dec -> Jan) by picking the year from `periodStart` or `periodEnd` that fits.
 */
export function resolveMonthDayInPeriod(
  monthToken: string,
  day: number,
  periodStart: string,
  periodEnd: string,
): string {
  const month = parseSpanishMonth(monthToken);
  const startYear = Number(periodStart.slice(0, 4));
  const endYear = Number(periodEnd.slice(0, 4));

  if (startYear === endYear) {
    return formatIsoDate(endYear, month, day);
  }

  // Year boundary (e.g. Dec 2024 -> Jan 2025): pick whichever year puts the date closest to/inside the period.
  const startMonth = Number(periodStart.slice(5, 7));
  const year = month >= startMonth ? startYear : endYear;
  return formatIsoDate(year, month, day);
}

/**
 * Resolve a yearless MSI purchase date (e.g. `Mar 05`) relative to the statement's `periodEnd`.
 * If the month/day is after `periodEnd` in the same year, the purchase happened in the previous year.
 */
export function resolvePastMonthDay(monthToken: string, day: number, referenceDate: string): string {
  const month = parseSpanishMonth(monthToken);
  const refYear = Number(referenceDate.slice(0, 4));
  const candidate = formatIsoDate(refYear, month, day);
  return candidate <= referenceDate ? candidate : formatIsoDate(refYear - 1, month, day);
}
