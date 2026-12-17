import { describe, expect, it } from "bun:test";
import { banamexCheckingParser } from "../src/parsers/banamex/checking.ts";
import { banamexCreditLegacyParser } from "../src/parsers/banamex/credit-legacy.ts";
import { banamexCreditUniversalParser } from "../src/parsers/banamex/credit-universal.ts";
import { PARSERS } from "../src/parsers/index.ts";
import { nuCheckingParser } from "../src/parsers/nu/checking.ts";
import { nuCreditLegacyParser } from "../src/parsers/nu/credit-legacy.ts";
import { nuCreditUniversalParser } from "../src/parsers/nu/credit-universal.ts";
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
      [690, [[309, "CITIBANAMEX ACME"]]],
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
          [99, "ACME BANAMEX"],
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

describe("Nu credit card legacy parser", () => {
  it("auto-detects and parses Nu legacy credit statements with categories, payments, and refunds", () => {
    const page1 = makePage(1, [
      [
        456,
        [
          [118, "Periodo"],
          [173, "05 JUN - 05 JUL (30 días)"],
        ],
      ],
      [
        437,
        [
          [118, "Fecha de corte"],
          [212, "05 JUL 2023"],
        ],
      ],
      [
        418,
        [
          [118, "Fecha límite de pago"],
          [244, "17 JUL 2023"],
        ],
      ],
      [
        333,
        [
          [118, "Saldo total del periodo"],
          [295, "Pago para no generar intereses"],
          [475, "$450.00"],
        ],
      ],
      [
        313,
        [
          [118, "$450.00"],
          [295, "Pago mínimo"],
          [378, "$75"],
        ],
      ],
    ]);

    const page2 = makePage(2, [
      [
        768,
        [
          [145, "TARJETA:"],
          [208, "5000 •••• •••• 9999"],
        ],
      ],
      [
        713,
        [
          [38, "USO DE TU TARJETA DE CRÉDITO"],
          [420, "Límite de crédito"],
          [518, "$5,000"],
        ],
      ],
      [
        680,
        [
          [141, "Compras, retiros y mensualidades del periodo"],
          [394, "$450.00"],
        ],
      ],
      [
        661,
        [
          [141, "Comisiones"],
          [209, "$0"],
        ],
      ],
      [
        623,
        [
          [141, "Saldo total pendiente a meses"],
          [310, "$0"],
        ],
      ],
      [
        604,
        [
          [141, "Límite disponible"],
          [241, "$4,550.00"],
        ],
      ],
      [
        541,
        [
          [40, "RESUMEN DE TRANSACCIONES"],
          [378, "MONTOS EN PESOS MEXICANOS"],
        ],
      ],
      [
        500,
        [
          [95, "Saldo al corte del periodo anterior (JUN 2023)"],
          [510, "$300.00"],
        ],
      ],
      [
        475,
        [
          [95, "Pagos a tu tarjeta en el periodo"],
          [502, "- $300.00"],
        ],
      ],
      [
        450,
        [
          [95, "Compras"],
          [504, "$550.00"],
        ],
      ],
      [
        425,
        [
          [95, "Abonos y devoluciones"],
          [509, "- $100.00"],
        ],
      ],
      [
        400,
        [
          [95, "Retiros de efectivo"],
          [525, "$0.00"],
        ],
      ],
      [
        375,
        [
          [95, "Comisiones"],
          [525, "$0.00"],
        ],
      ],
      [
        350,
        [
          [95, "Intereses de saldo revolvente"],
          [525, "$0.00"],
        ],
      ],
      [
        325,
        [
          [95, "Intereses de saldo a meses"],
          [525, "$0.00"],
        ],
      ],
      [
        300,
        [
          [95, "IVA"],
          [525, "$0.00"],
        ],
      ],
      [
        250,
        [
          [95, "Saldo a meses con o sin intereses de este periodo"],
          [525, "$0.00"],
        ],
      ],
      [107, [[39, "Nu México Financiera, S.A. de C.V., S.F.P."]]],
    ]);

    const page3 = makePage(3, [
      [
        720,
        [
          [40, "TRANSACCIONES"],
          [149, "DE 05 JUN A 05 JUL (30 DÍAS)"],
        ],
      ],
      [
        688,
        [
          [97, "10 JUN"],
          [171, "Servicio"],
          [262, "Streaming Demo"],
          [509, "$150.00"],
        ],
      ],
      [
        664,
        [
          [275, "Cambio (MXN 1.00 = $1)"],
          [488, "MXN 150.00"],
        ],
      ],
      [
        638,
        [
          [97, "12 JUN"],
          [171, "¡Muchas gracias!"],
          [262, "Pago a tu tarjeta de crédito"],
          [498, "- $300.00"],
        ],
      ],
      [
        613,
        [
          [97, "20 JUN"],
          [171, "Ocio"],
          [262, "Tienda Demo"],
          [509, "$400.00"],
        ],
      ],
      [
        588,
        [
          [97, "22 JUN"],
          [273, "Devolución"],
          [506, "- $100.00"],
        ],
      ],
      [
        550,
        [
          [262, "Saldo final del periodo"],
          [501, "$450.00"],
        ],
      ],
    ]);

    const pdf = makePdf("nu-sample.pdf", [page1, page2, page3]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(nuCreditLegacyParser.id);
    if (parsed.accountType !== "credit_card") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.cardLast4).toBe("9999");
    expect(stmt.periodStart).toBe("2023-06-05");
    expect(stmt.periodEnd).toBe("2023-07-05");
    expect(stmt.dueDate).toBe("2023-07-17");
    expect(stmt.transactions).toHaveLength(4);
    expect(stmt.transactions[0]).toMatchObject({
      operationDate: "2023-06-10",
      category: "Servicio",
      kind: "charge",
      amount: { mxn: 150, atoms: "1500000" },
    });
    expect(stmt.transactions[1]?.kind).toBe("payment");
    expect(stmt.transactions[3]?.kind).toBe("refund");
    expect(stmt.reconciliation.ok).toBe(true);
  });
});

describe("Nu credit card universal parser", () => {
  it("auto-detects and parses Nu universal credit statements with MSI and refunds", () => {
    const page1 = makePage(1, [
      [
        738,
        [
          [308, "Periodo:"],
          [431, "12 ABR 2026 al 11 MAY 2026"],
        ],
      ],
      [
        684,
        [
          [308, "Fecha límite de pago"],
          [390, ":"],
          [451, "Viernes, 22 MAY 2026"],
        ],
      ],
      [676, [[53, "Producto: Tarjeta de Crédito Nu, Demo"]]],
      [662, [[53, "Número de tarjeta: XXXX-XXXX-XXXX-8888"]]],
      [
        622,
        [
          [308, "Pago mínimo"],
          [361, ":"],
          [502, "$200.00"],
        ],
      ],
      [428, [[61, "RESUMEN DE CARGOS Y ABONOS DEL PERIODO"]]],
      [
        408,
        [
          [53, "Adeudo del periodo anterior"],
          [216, "="],
          [246, "$500.00"],
        ],
      ],
      [
        387,
        [
          [53, "Cargos regulares (no a meses)"],
          [216, "+"],
          [240, "$300.00"],
        ],
      ],
      [
        369,
        [
          [53, "Cargos y compras a meses (capital)"],
          [216, "+"],
          [247, "$250.00"],
        ],
      ],
      [
        351,
        [
          [53, "Monto de intereses"],
          [216, "+"],
          [254, "$0.00"],
        ],
      ],
      [
        334,
        [
          [53, "Monto de comisiones"],
          [216, "+"],
          [254, "$0.00"],
        ],
      ],
      [
        315,
        [
          [53, "IVA de intereses y comisiones"],
          [216, "+"],
          [254, "$0.00"],
        ],
      ],
      [
        298,
        [
          [53, "Pagos y abonos"],
          [216, "-"],
          [246, "$500.00"],
        ],
      ],
      [
        278,
        [
          [53, "PAGO PARA NO GENERAR INTERESES"],
          [216, "="],
          [240, "$550.00"],
        ],
      ],
      [
        153,
        [
          [308, "Saldo cargos a meses"],
          [481, "$500.00"],
        ],
      ],
      [
        134,
        [
          [337, "Saldo deudor total"],
          [518, "$0.00"],
        ],
      ],
      [
        115,
        [
          [337, "Límite de crédito"],
          [498, "$10,000.00"],
        ],
      ],
      [
        96,
        [
          [337, "Crédito disponible"],
          [500, "$8,950.00"],
        ],
      ],
    ]);

    const page2 = makePage(2, [
      [605, [[172, "COMPRAS Y CARGOS DIFERIDOS A MESES SIN INTERESES"]]],
      [
        526,
        [
          [48, "13 MAR 2026"],
          [103, "Tienda MSI - 2/4"],
          [276, "$1,000.00"],
          [338, "$500.00"],
          [400, "$250.00"],
          [463, "2/4"],
        ],
      ],
    ]);

    const page3 = makePage(3, [
      [740, [[170, "CARGOS, ABONOS Y COMPRAS REGULARES (NO A MESES)"]]],
      [
        673,
        [
          [48, "13 MAR 2026"],
          [110, "12 ABR 2026"],
          [200, "Tienda MSI - 2/4 | RFC: S.I."],
          [512, "+$250.00"],
        ],
      ],
      [
        625,
        [
          [48, "15 ABR 2026"],
          [110, "16 ABR 2026"],
          [200, "Comercio Demo | RFC: S.I."],
          [512, "+$300.00"],
        ],
      ],
      [
        577,
        [
          [48, "20 ABR 2026"],
          [110, "20 ABR 2026"],
          [200, "¡Grácias por tu pago! | RFC: S.I."],
          [513, "-$500.00"],
        ],
      ],
      [
        520,
        [
          [399, "Total de cargos"],
          [505, "+$550.00"],
        ],
      ],
      [
        495,
        [
          [397, "Total de abonos"],
          [512, "-$500.00"],
        ],
      ],
    ]);

    const pdf = makePdf("nu-universal-sample.pdf", [page1, page2, page3]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(nuCreditUniversalParser.id);
    if (parsed.accountType !== "credit_card") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.format).toBe("universal");
    expect(stmt.cardLast4).toBe("8888");
    expect(stmt.summary.totalDebt).toEqual({ mxn: 1050, atoms: "10500000" });
    expect(stmt.transactions).toHaveLength(3);
    expect(stmt.transactions[0]).toMatchObject({
      kind: "installment_charge",
      installment: { current: 2, total: 4 },
    });
    expect(stmt.transactions[2]?.kind).toBe("payment");
    expect(stmt.installmentPlans[0]).toMatchObject({
      purchaseDate: "2026-03-13",
      currentPayment: 2,
      totalPayments: 4,
      remainingPayments: 2,
    });
    expect(stmt.reconciliation.ok).toBe(true);
  });
});

describe("Nu checking (Cuenta Nu) parser", () => {
  it("auto-detects and parses Cuenta Nu with interest, breakdown, and Cajita internal transfers", () => {
    const page1 = makePage(1, [
      [774, [[428, "Cuenta Nu: 00000000001"]]],
      [729, [[406, "Periodo: del 01 al 30 nov 2026"]]],
      [
        481,
        [
          [58, "Saldo inicial"],
          [478, "$1,000.00"],
        ],
      ],
      [
        453,
        [
          [58, "Depósitos"],
          [480, "+$500.00"],
        ],
      ],
      [
        425,
        [
          [58, "Gastos"],
          [479, "-$200.00"],
        ],
      ],
      [
        397,
        [
          [58, "Comisiones cobradas por Nu"],
          [507, "$0.00"],
        ],
      ],
      [
        369,
        [
          [58, "Dinero generado este mes"],
          [491, "$15.50"],
        ],
      ],
      [
        340,
        [
          [58, "Saldo al generar este estado de cuenta"],
          [480, "$1,315.50"],
        ],
      ],
      [
        243,
        [
          [109, "En su Cuenta"],
          [275, "Total Cajitas"],
        ],
      ],
      [
        229,
        [
          [109, "$315.50"],
          [275, "$1,000.00"],
        ],
      ],
      [
        197,
        [
          [229, "Disponible 24/7"],
          [330, "$600.00"],
        ],
      ],
      [
        188,
        [
          [229, "Congelado"],
          [348, "$400.00"],
        ],
      ],
      [44, [[50, "Nubank, S.A., Institución de Banca Múltiple"]]],
    ]);

    const page2 = makePage(2, [
      [472, [[83, "Detalle de movimientos en tu cuenta"]]],
      [
        443,
        [
          [58, "FECHA"],
          [138, "DEL 01 AL 30 NOV 2026 (30 DÍAS)"],
          [399, "MONTO EN PESOS"],
        ],
      ],
      [407, [[56, "30 NOV"]]],
      [
        399,
        [
          [136, "Transferencia Demo"],
          [487, "+$500.00"],
        ],
      ],
      [392, [[56, "2026"]]],
      [
        350,
        [
          [56, "25 NOV 2026"],
          [136, "Depósito en Cajita: ahorro_demo"],
          [482, "-$300.00"],
        ],
      ],
      [
        310,
        [
          [56, "20 NOV 2026"],
          [136, "Pago Demo"],
          [482, "-$200.00"],
        ],
      ],
      [
        270,
        [
          [56, "18 NOV 2026"],
          [136, "Retiro de Cajita: ahorro_demo"],
          [482, "+$200.00"],
        ],
      ],
      [120, [[60, "Con estos movimientos, tu saldo promedio del periodo fue de $1,100.00"]]],
    ]);

    const page3 = makePage(3, [
      [752, [[83, "Detalle de movimientos de tus cajitas"]]],
      [
        700,
        [
          [56, "25 NOV 2026"],
          [136, "Depósito en Cajita: ahorro_demo"],
          [482, "+$300.00"],
        ],
      ],
    ]);

    const pdf = makePdf("nu-checking-sample.pdf", [page1, page2, page3]);
    const parsed = parseStatement(pdf, PARSERS);

    expect(parsed.parser.id).toBe(nuCheckingParser.id);
    if (parsed.accountType !== "checking") throw new Error("unreachable");

    const stmt = parsed.statement;
    expect(stmt.periodStart).toBe("2026-11-01");
    expect(stmt.periodEnd).toBe("2026-11-30");
    expect(stmt.summary.interestEarned).toEqual({ mxn: 15.5, atoms: "155000" });
    expect(stmt.summary.breakdown).toEqual({
      checking: { mxn: 315.5, atoms: "3155000" },
      savingsTotal: { mxn: 1000, atoms: "10000000" },
      savingsAvailable: { mxn: 600, atoms: "6000000" },
      savingsFrozen: { mxn: 400, atoms: "4000000" },
    });
    expect(stmt.transactions).toHaveLength(4);
    expect(stmt.transactions[0]).toMatchObject({
      date: "2026-11-30",
      kind: "deposit",
      amount: { mxn: 500, atoms: "5000000" },
    });
    expect(stmt.transactions[1]).toMatchObject({
      kind: "internal_transfer",
      bucket: "ahorro_demo",
      amount: { mxn: -300, atoms: "-3000000" },
    });
    expect(stmt.transactions[2]).toMatchObject({ kind: "withdrawal", amount: { mxn: -200, atoms: "-2000000" } });
    expect(stmt.transactions[3]).toMatchObject({
      kind: "internal_transfer",
      bucket: "ahorro_demo",
      amount: { mxn: 200, atoms: "2000000" },
    });
    expect(stmt.reconciliation.ok).toBe(true);
  });
});
