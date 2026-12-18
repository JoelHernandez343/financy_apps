import { describe, expect, it } from "bun:test";
import { hashCropped1BitMask, normalizeBancanetText } from "../src/bancanet-glyphs.ts";

describe("BancaNet web PDF decoding helpers", () => {
  it("normalizes broken Spanish accents from BancaNet web font encoding", () => {
    expect(normalizeBancanetText("N£mero de d¥as en el periodo")).toBe("Número de días en el periodo");
    expect(normalizeBancanetText("L¥mite de cr©dito y administraciìn")).toBe("Límite de crédito y administración");
    expect(normalizeBancanetText("est•n en la secciìn åNOTASÐ")).toBe("están en la sección “NOTAS”");
  });

  it("hashes 1-bit monochrome masks identically regardless of surrounding padding", () => {
    // 8x4 mask with a 2x2 ink square in the top-left corner (rows 0-1, cols 0-1)
    const tight = new Uint8Array([0xc0, 0xc0, 0x00, 0x00]);
    // 8x6 mask with the exact same 2x2 ink square shifted down 1 row and right 2 cols
    const padded = new Uint8Array([0x00, 0x30, 0x30, 0x00, 0x00, 0x00]);

    const h1 = hashCropped1BitMask(8, 4, tight);
    const h2 = hashCropped1BitMask(8, 6, padded);

    expect(h1).toBeDefined();
    expect(h2).toBeDefined();
    expect(h1?.hash).toBe(h2?.hash);
    expect(h1?.minX).toBe(0);
    expect(h1?.maxX).toBe(1);
    expect(h2?.minX).toBe(2);
    expect(h2?.maxX).toBe(3);
  });

  it("returns undefined for blank or mismatched-length masks", () => {
    expect(hashCropped1BitMask(8, 2, new Uint8Array([0x00, 0x00]))).toBeUndefined();
    expect(hashCropped1BitMask(8, 2, new Uint8Array([0xff]))).toBeUndefined();
  });
});
