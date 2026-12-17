import { describe, expect, it } from "bun:test";
import { banamexCheckingParser } from "../src/parsers/banamex/checking.ts";
import { banamexCreditLegacyParser } from "../src/parsers/banamex/credit-legacy.ts";
import { banamexCreditUniversalParser } from "../src/parsers/banamex/credit-universal.ts";
import { PARSERS } from "../src/parsers/index.ts";
import { detectParser, parseStatement, type StatementParser } from "../src/parsers/types.ts";
import { groupItemsIntoLines, type ExtractedPdf, type PdfPage, type PdfTextItem } from "../src/pdf.ts";

function makePage(pageNumber: number, rows: [number, [number, string][]][]): PdfPage {
  const items: PdfTextItem[] = rows.flatMap(([y, cols]) =>
    cols.map(([x, text]) => ({ text, x, y, width: text.length * 5, height: 10 })),
  );
  const lines = groupItemsIntoLines(items);
  return {
    pageNumber,
    width: 612,
    height: 792,
    items,
    lines,
    text: lines.map((line) => line.text).join("\n"),
  };
}

function makePdf(sourceFile: string, pages: PdfPage[]): ExtractedPdf {
  return {
    sourceFile,
    pages,
    fullText: pages.map((page) => page.text).join("\n\n"),
  };
}

describe("detectParser", () => {
  it("throws when no parser matches", () => {
    const unknown = makePdf("unknown.pdf", [makePage(1, [[700, [[20, "Some Other Bank Statement"]]]])]);
    expect(() => detectParser(unknown, PARSERS)).toThrow(/No parser matched/);
  });

  it("throws when multiple parsers match", () => {
    const alwaysMatchA: StatementParser = { ...banamexCheckingParser, id: "a", matches: () => true };
    const alwaysMatchB: StatementParser = { ...banamexCheckingParser, id: "b", matches: () => true };
    const pdf = makePdf("dup.pdf", [makePage(1, [[700, [[20, "anything"]]]])]);
    expect(() => detectParser(pdf, [alwaysMatchA, alwaysMatchB])).toThrow(/Ambiguous parser match/);
  });
});

describe("Banamex credit card legacy parser", () => {
  it("auto-detects and parses legacy format including 2-line FX and MSI", () => {
    const page1 = makePage(1, [
      [710, [[309, "Tarjeta de Crédito"]]],
      [690, [[309, "ACME CARD"]]],
      [660, [[309, "Del 4 de abril al 03 de mayo de 2024,"]]],
      [
        630,
        [
          [26, "NÚMERO DE TARJETA"],
          [180, "4000 0000 0000 1234"],
          [303, "LÍMITE DE CRÉDITO"],
          [510, "10,000.00"],
        ],
      ],
      [
        610,
        [
          [303, "CRÉDITO DISPONIBLE"],
          [510, "7,400.00"],
        ],
      ],
      [
        580,
        [
          [26, "FECHA LÍMITE DE PAGO"],
          [191, "23 mayo, 2024"],
        ],
      ],
      [
        565,
        [
          [26, "PAGO MÍNIMO REQUERIDO"],
          [225, "$300.00"],
        ],
      ],
      [
        551,
        [
          [303, "NIVEL DE USO"],
          [508, "Pesos M. N."],
        ],
      ],
      [
        539,
        [
          [303, "Saldo Anterior"],
          [517, "1,000.00"],
        ],
      ],
      [
        528,
        [
          [303, "Compras/Disposiciones"],
          [524, "1,600.00"],
        ],
      ],
      [
        517,
        [
          [303, "Comisiones Cobradas"],
          [537, "0.00"],
        ],
      ],
      [
        505,
        [
          [303, "Intereses Cargados"],
          [537, "0.00"],
        ],
      ],
      [
        496,
        [
          [303, "IVA"],
          [538, "0.00"],
        ],
      ],
      [
        484,
        [
          [303, "Pagos/Reembolsos/Devoluciones"],
          [524, "1,000.00-"],
        ],
      ],
      [
        473,
        [
          [303, "Saldo Actual al Corte"],
          [511, "1,600.00"],
        ],
      ],
      [
        462,
        [
          [303, "Saldo Pagos Diferidos"],
          [521, "1,000.00"],
        ],
      ],
      [
        450,
        [
          [303, "Saldo Total"],
          [511, "2,600.00"],
        ],
      ],
      [200, [[26, "Detalle de Operaciones"]]],
      [
        180,
        [
          [26, "Abr 5"],
          [68, "TIENDA MSI"],
          [180, "002 de 003"],
          [522, "500.00"],
        ],
      ],
      [
        165,
        [
          [26, "Abr 10"],
          [68, "PAGO INTERBANCARIO"],
          [518, "1,000.00-"],
        ],
      ],
      [
        150,
        [
          [26, "Abr 12"],
          [68, "COMERCIO EXTERIOR"],
        ],
      ],
      [
        138,
        [
          [68, "TC1*"],
          [93, "17.000000"],
          [340, "USD"],
          [451, "64.71"],
          [522, "1,100.00"],
        ],
      ],
      [110, [[26, "MENSUALIDADES SIN INTERESES - EN PESOS MONEDA NACIONAL"]]],
      [
        90,
        [
          [26, "Mar 05"],
          [79, "TIENDA MSI"],
          [341, "1,500.00"],
          [428, "1 de 3"],
          [521, "500.00"],
        ],
      ],
      [
        75,
        [
          [79, "Saldo pendiente"],
          [518, "500.00"],
        ],
      ],
    ]);

    const pdf = makePdf("legacy-sample.pdf", [page1]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(banamexCreditLegacyParser.id);
    expect(parsed.accountType).toBe("credit_card");
    if (parsed.accountType !== "credit_card") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.format).toBe("legacy");
    expect(stmt.cardLast4).toBe("1234");
    expect(stmt.periodStart).toBe("2024-04-04");
    expect(stmt.periodEnd).toBe("2024-05-03");
    expect(stmt.dueDate).toBe("2024-05-23");
    expect(stmt.transactions).toHaveLength(3);
    expect(stmt.transactions[0]?.kind).toBe("installment_charge");
    expect(stmt.transactions[0]?.installment).toEqual({ current: 2, total: 3 });
    expect(stmt.transactions[2]?.amount).toEqual({ mxn: 1100, atoms: "11000000" });
    expect(stmt.installmentPlans[0]).toMatchObject({
      purchaseDate: "2024-03-05",
      currentPayment: 2,
      totalPayments: 3,
      remainingPayments: 1,
    });
    expect(stmt.reconciliation.ok).toBe(true);
  });
});

describe("Banamex credit card universal parser", () => {
  it("auto-detects and parses universal format with SPEI and MSI", () => {
    const page1 = makePage(1, [
      [708, [[408, "Tarjeta de Crédito"]]],
      [
        648,
        [
          [309, "Periodo:"],
          [464, "4-nov-2026 al 03-dic-2026"],
        ],
      ],
      [
        620,
        [
          [26, "Tarjeta de Crédito"],
          [99, "ACME EXAMPLE"],
        ],
      ],
      [
        610,
        [
          [26, "Número de tarjeta"],
          [180, "4000 0000 0000 5678"],
        ],
      ],
      [
        602,
        [
          [310, "Fecha límite de pago:"],
          [454, "miércoles, 23-dic-2026"],
        ],
      ],
      [
        585,
        [
          [309, "Pago para no generar intereses:"],
          [522, "$750.00"],
        ],
      ],
      [
        556,
        [
          [310, "Pago mínimo:"],
          [529, "$200.00"],
        ],
      ],
      [392, [[59, "RESUMEN DE CARGOS Y ABONOS DEL PERIODO"]]],
      [
        378,
        [
          [50, "Adeudo del periodo anterior"],
          [187, "="],
          [208, "$1,000.00"],
        ],
      ],
      [
        363,
        [
          [26, "Cargos regulares (no a meses)"],
          [187, "+"],
          [208, "$500.00"],
        ],
      ],
      [
        351,
        [
          [26, "Cargos compras a meses (capital)"],
          [187, "+"],
        ],
      ],
      [347, [[208, "$250.00"]]],
      [
        336,
        [
          [26, "Monto de Intereses"],
          [187, "+"],
        ],
      ],
      [333, [[208, "$0.00"]]],
      [
        321,
        [
          [26, "Monto de comisiones"],
          [187, "+"],
          [208, "$0.00"],
        ],
      ],
      [
        306,
        [
          [26, "IVA de Intereses y comisiones"],
          [187, "+"],
          [208, "$0.00"],
        ],
      ],
      [
        292,
        [
          [26, "Pagos y abonos"],
          [188, "-"],
          [244, "$1,000.00"],
        ],
      ],
      [
        176,
        [
          [303, "Saldo cargos a meses:"],
          [461, "$ 500.00"],
        ],
      ],
      [
        163,
        [
          [303, "Saldo deudor total:"],
          [521, "$ 1,250.00"],
        ],
      ],
      [
        147,
        [
          [303, "Límite de crédito:"],
          [516, "$ 20,000.00"],
        ],
      ],
      [
        132,
        [
          [303, "Crédito disponible:"],
          [516, "$ 18,750.00"],
        ],
      ],
    ]);

    const page2 = makePage(2, [
      [679, [[178, "COMPRAS Y CARGOS DIFERIDOS A MESES SIN INTERESES"]]],
      [
        630,
        [
          [26, "09-nov-2026"],
          [77, "TIENDA EJEMPLO"],
          [291, "$750.00"],
          [351, "$500.00"],
          [408, "$250.00"],
          [468, "1 de 3"],
        ],
      ],
      [594, [[177, "CARGOS, ABONOS Y COMPRAS REGULARES (NO A MESES)"]]],
      [
        550,
        [
          [33, "05-nov-2026"],
          [90, "06-nov-2026"],
          [155, "SUPERMERCADO EJEMPLO"],
          [471, "+"],
          [523, "$500.00"],
        ],
      ],
      [
        535,
        [
          [33, "09-nov-2026"],
          [90, "11-nov-2026"],
          [155, "TIENDA EJEMPLO 001 de 003"],
          [471, "+"],
          [523, "$250.00"],
        ],
      ],
      [
        520,
        [
          [33, "20-nov-2026"],
          [90, "21-nov-2026"],
          [155, "PAGO INTERBANCARIO"],
        ],
      ],
      [505, [[155, "PAGO RECIBIDO DE: BANCO DEMO CUENTA ORDENANTE: 000000000000000000"]]],
      [
        490,
        [
          [155, "REFERENCIA: 0201126"],
          [471, "-"],
          [523, "$1,000.00"],
        ],
      ],
      [
        470,
        [
          [400, "Total cargos"],
          [471, "+"],
          [523, "$750.00"],
        ],
      ],
      [
        455,
        [
          [400, "Total abonos"],
          [471, "-"],
          [523, "$1,000.00"],
        ],
      ],
    ]);

    const pdf = makePdf("universal-sample.pdf", [page1, page2]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(banamexCreditUniversalParser.id);
    if (parsed.accountType !== "credit_card") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.format).toBe("universal");
    expect(stmt.cardLast4).toBe("5678");
    expect(stmt.transactions).toHaveLength(3);
    expect(stmt.transactions[2]?.spei).toEqual({ senderBank: "BANCO DEMO", reference: "0201126" });
    expect(stmt.installmentPlans[0]?.monthlyPayment).toEqual({ mxn: 250, atoms: "2500000" });
    expect(stmt.reconciliation.ok).toBe(true);
  });
});

describe("Banamex checking parser", () => {
  it("auto-detects and parses MiCuenta statements including singular counts and info rows", () => {
    const page1 = makePage(1, [
      [774, [[206, "ESTADO DE CUENTA AL 06 DE MAYO DE 2024"]]],
      [421, [[191, "RESUMEN GENERAL"]]],
      [349, [[224, "MiCuenta"]]],
      [338, [[19, "RESUMEN DEL 07/ABR/2024 AL 06/MAY/2024"]]],
      [
        315,
        [
          [19, "Saldo Anterior"],
          [295, "$100.00"],
        ],
      ],
      [
        303,
        [
          [19, "(+)"],
          [65, "1 Depósito"],
          [270, "$500.00"],
        ],
      ],
      [
        292,
        [
          [19, "(-"],
          [26, ")"],
          [65, "1 Retiro"],
          [270, "$200.00"],
        ],
      ],
      [
        279,
        [
          [19, "SALDO AL 06 DE MAYO DE 2024"],
          [295, "$400.00"],
        ],
      ],
    ]);

    const page2 = makePage(2, [
      [716, [[170, "DETALLE DE OPERACIONES"]]],
      [
        693,
        [
          [19, "FECHA"],
          [130, "CONCEPTO"],
          [271, "RETIROS"],
          [337, "DEPOSITOS"],
          [425, "SALDO"],
        ],
      ],
      [
        680,
        [
          [14, "07 ABR"],
          [58, "SALDO ANTERIOR"],
          [460, "100.00"],
        ],
      ],
      [
        665,
        [
          [14, "10 ABR"],
          [58, "EXENCION COBRO COMISION"],
          [460, "100.00"],
        ],
      ],
      [
        650,
        [
          [14, "15 ABR"],
          [58, "NOMINA RECIBIDA"],
          [359, "500.00"],
          [435, "600.00"],
        ],
      ],
      [
        635,
        [
          [14, "16 ABR"],
          [58, "TRANSFERENCIA SPEI"],
          [283, "200.00"],
          [435, "400.00"],
        ],
      ],
    ]);

    const pdf = makePdf("checking-sample.pdf", [page1, page2]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(banamexCheckingParser.id);
    if (parsed.accountType !== "checking") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.periodStart).toBe("2024-04-07");
    expect(stmt.periodEnd).toBe("2024-05-06");
    expect(stmt.transactions).toHaveLength(3);
    expect(stmt.transactions[0]?.kind).toBe("info");
    expect(stmt.transactions[1]).toMatchObject({
      date: "2024-04-15",
      kind: "deposit",
      amount: { mxn: 500, atoms: "5000000" },
    });
    expect(stmt.transactions[2]).toMatchObject({
      date: "2024-04-16",
      kind: "withdrawal",
      amount: { mxn: -200, atoms: "-2000000" },
    });
    expect(stmt.reconciliation.ok).toBe(true);
  });
});
