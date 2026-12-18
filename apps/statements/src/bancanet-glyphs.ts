import { createHash } from "node:crypto";
import { OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PdfTextItem } from "./pdf.ts";

/**
 * BancaNet web-downloaded PDFs use a non-standard font encoding for Spanish accents
 * on regular text and render every bold character as a 1-bit monochrome ImageMask XObject.
 * This module normalizes those accents and deterministically decodes the bold glyph bitmaps
 * back into positioned PdfTextItems so the standard Banamex parser handles them unchanged.
 */

const ACCENT_FIXES: readonly [string, string][] = [
  ["•", "á"],
  ["©", "é"],
  ["¥", "í"],
  ["ì", "ó"],
  ["£", "ú"],
  ["å", "“"],
  ["Ð", "”"],
];

/** Fix broken Spanish accent characters in BancaNet web PDFs. */
export function normalizeBancanetText(text: string): string {
  return ACCENT_FIXES.reduce((acc, [bad, good]) => acc.replaceAll(bad, good), text);
}

/** Cropped 1-bit bitmap SHA-256 prefix -> character for BancaNet web bold glyphs. */
export const BANCANET_GLYPH_MAP: Readonly<Record<string, string>> = {
  "00588c130302": "A",
  "02256efc626c": "C",
  "023b5b8d330a": "5",
  "02e5ecb41da0": "6",
  "02ebc0055810": ".",
  "0399c66b1e19": "Á",
  "042c98019cac": ":",
  "049d381b17db": "-",
  "0596fd17e7d7": "r",
  "066749b11285": "q",
  "076277d9441d": "L",
  "07fff8404df0": "i",
  "086137d32ab7": "B",
  "0a1fb0f0f088": ".",
  "0c6caa468682": "a",
  "0c7b1b3e31ec": "j",
  "0ca860770319": "4",
  "0cde66bfa548": "2",
  "0cdfb7a823dd": "a",
  "0edddfafbea8": "v",
  "0f88137a9690": ".",
  "104c0fce0a8a": "2",
  "11a0a41d1da3": "5",
  "11db11aa9731": ")",
  "12a18e916582": "/",
  "12bcae298d1c": "7",
  "1587173d5ed9": "6",
  "15f5173d541f": "6",
  "163cfb362fb0": "3",
  "16aa0d9bd51d": "z",
  "172438e1dfcc": "ó",
  "17328b9e3154": "0",
  "17e8cf9944ac": "t",
  "189c6dc0bf1c": "X",
  "18e1e501d1d1": ".",
  "1a8352abd59c": "O",
  "1a8ddd99a771": "9",
  "1ad410fb551c": "2",
  "1ae6ba77c5ce": "j",
  "1bb8ba30dcf3": "3",
  "1bff74209d52": "O",
  "1cfb98d0aacb": "1",
  "1d712526ffe4": "2",
  "1da4cecbd7bb": "r",
  "1db788f8509b": ")",
  "1df579cb4bf9": "•",
  "1ef329fa8480": "q",
  "1efe49908b7e": "o",
  "1f951f638429": "?",
  "1ff153bf784d": "8",
  "2065d4915918": "2",
  "208f78330aca": "Z",
  "20901bb30cc3": "m",
  "21a9f0ec0b4b": "9",
  "21bf81d85fb3": "n",
  "234b243f56f7": "3",
  "236a6583965b": "Z",
  "23dc170bf0f9": "=",
  "24215f4508de": "Ú",
  "24b9474d837e": "•",
  "254496acfecb": "+",
  "2549d4ea85e8": "-",
  "25beecee2602": "ó",
  "26ab6c293a8c": "r",
  "26dcb25ecaa3": ".",
  "2789f03f955a": "•",
  "279eb0291523": "2",
  "27b3bf90e391": "s",
  "283d3c9713f4": "G",
  "289b73c97199": "P",
  "2a32e33a6f38": "U",
  "2b6a490b8f15": "4",
  "2b6fede7aa8f": "r",
  "2bf6891d93b9": "7",
  "2c4924cb93c0": "c",
  "2cc99afee3ca": "q",
  "2dc20b9dd521": "%",
  "2df983b12095": "-",
  "2f2bb8cdfaee": "T",
  "2f3519d191dc": "y",
  "2f7b75c1b072": "ó",
  "30e277adb56a": "3",
  "310956d993f3": "m",
  "311959d34c82": "B",
  "313e73b4c673": "z",
  "316d2825fb3c": "5",
  "31f06cd57c13": "O",
  "3285542d58f4": "I",
  "3333974c4ce1": "P",
  "33d253ba79cf": "C",
  "34fb240980b5": "9",
  "35c7cfe03491": "d",
  "360a0f299bd8": ".",
  "360eba4b7650": "3",
  "36172ef6009a": "j",
  "362e52267d71": ".",
  "36f72eb6fe9b": "C",
  "37bdde4cd06d": "8",
  "385b0508d2af": "r",
  "3a3e85a28f85": ".",
  "3ab99d2dbd7e": "a",
  "3b2f7530fcd5": "2",
  "3d7c3893fb85": "S",
  "3fd4844aaf97": "1",
  "405b6ef3e47e": "0",
  "40c2e097b24a": "X",
  "41c57d46b48a": "c",
  "42835f7383c6": "S",
  "43b6af479bd6": "x",
  "43caebfdd760": "e",
  "448959349166": "Ú",
  "45705802b986": ":",
  "462055070c8a": "%",
  "46413c01cb41": "X",
  "46cd21a0c20a": "Í",
  "477a421a225a": "k",
  "47dde2b8f42c": "1",
  "4817cd4ca1f9": "9",
  "483e032d2578": "M",
  "4846fd23e14d": "8",
  "485c857c7b1d": "9",
  "48fa12713387": "p",
  "49ea0bf73972": "-",
  "4afbf504887b": "Ñ",
  "4bc82dd163a4": "C",
  "4c3a53996b4b": "9",
  "4c5287d37cd2": "2",
  "4ca7895633e1": "x",
  "4d46546c3bde": "i",
  "4d8eb7ae1034": "O",
  "4ef6b2a65942": "k",
  "4f3cb6de2b79": "6",
  "4ffff8140dd8": "h",
  "51614eed6046": "5",
  "52d6d9ae6c96": "3",
  "52f99cf3b5e3": "S",
  "530c79cb1379": "R",
  "533eafc18030": ".",
  "539488acd107": "r",
  "539e4dbef562": "F",
  "54575f9efda2": "A",
  "567444cd00ba": "a",
  "57df747665e8": "I",
  "5806d4aab4de": ",",
  "5864d793ef26": "M",
  "587199f4404e": "á",
  "59a38fce3c01": "D",
  "59edda4dcbf9": "J",
  "5bc5e2490f58": ".",
  "5c56a5638dea": "2",
  "5d12b5bf4433": "j",
  "5d708b9694d5": "q",
  "5dd54f53e295": "n",
  "5e1ecac3a916": "4",
  "5e903144191b": "n",
  "5f38cb8c7746": "u",
  "5fda5c4e38f8": ".",
  "6036f7cbcee3": "4",
  "60707269ea5a": "m",
  "6175ad3278bf": "é",
  "619297a1034c": "é",
  "620ff901c005": "0",
  "62203e73f72a": "e",
  "63039c662102": "N",
  "637ecae5fe49": "8",
  "6476ac60d878": "9",
  "64e00990718a": "u",
  "6542127e15dd": "2",
  "65b34c2f3a93": "2",
  "66cbb05add4f": "X",
  "675d43073ce8": "í",
  "680b04758086": "i",
  "6a313aec62b9": ".",
  "6a8021e287b4": "D",
  "6aec7a992882": "4",
  "6cb6a149c242": "r",
  "6dac0301e4f6": "ó",
  "6e0fd37e1730": "V",
  "6e4d2daa72a9": "r",
  "6f387dad59ee": "3",
  "6fad727a2638": "i",
  "6fc6218f84b6": ".",
  "7018e3491113": "d",
  "718757daea24": "8",
  "71f050946952": "J",
  "721e40d73bfd": "b",
  "72429f8c5aed": "m",
  "728aa7be35a8": "e",
  "73a8b619297b": "C",
  "75523913cdbb": "i",
  "75c136a6dcc3": "o",
  "76c64f9c8ac0": "B",
  "76e73a03c097": ".",
  "771e06d6175b": "a",
  "785975c669dc": "0",
  "78e90f56d0fd": "d",
  "7960d5cab3a7": "6",
  "79c9654a60d6": "i",
  "7a41c41275a4": "Z",
  "7b0c7fb0eb7a": ":",
  "7b3e0be7c00b": "L",
  "7c468650d9ec": "1",
  "7cdbcec47a30": "t",
  "7e2814287559": "R",
  "7f2793f41a66": "4",
  "819630f42ac4": "I",
  "81b8fe66ee33": "b",
  "8287ce669496": "h",
  "84c6e483554f": "R",
  "8573a86e6bcf": ".",
  "87bd5252f215": "C",
  "88073e19b5ef": "%",
  "88f4daac8af8": "9",
  "894f51f06777": "Q",
  "898c491d3cf0": "d",
  "899e31c78d53": "H",
  "8bad0ee671df": "A",
  "8ca0309ec388": "J",
  "8da54affd67e": "7",
  "8e4d82480841": "N",
  "8ea4fc783067": "S",
  "9115d0f13599": "?",
  "911ad45b96c2": ".",
  "91572ddfeca7": "2",
  "9201607fef64": "7",
  "92ae809cd766": "e",
  "9338e6033746": "t",
  "9346520aafe5": "F",
  "953a873002e8": "O",
  "968425ad2f80": "i",
  "969eccd40168": "0",
  "98ed3dfc7a7a": "a",
  "99d6ede3d998": "é",
  "9a4e7b897273": "a",
  "9a54e0448bfe": "S",
  "9a766baa2899": "X",
  "9a898811820e": "B",
  "9aa9be63d3bd": "0",
  "9b99932e3134": "L",
  "9c185466da4a": "e",
  "9d25ce342f0e": "5",
  "9de05f9aa767": "'",
  "9efe1f5458d3": "Z",
  "9f86b40267f3": "Í",
  a08c2910b5ae: "w",
  a0facd7d10ae: "V",
  a14cd30ef6d7: "5",
  a1f8a4ce8653: "e",
  a400665f0b16: "2",
  a47ad2792908: "X",
  a60ceac3471d: "U",
  a64dc6e8b700: "C",
  a68a96b3029b: ".",
  a7bee14371f0: "6",
  a8b1c4f5741f: ",",
  ab4daf0392d8: "E",
  ab88b5c66d10: "C",
  ac0c7ac139a9: "*",
  ac5da158c624: "5",
  accfc9ba54c8: "h",
  ad22d0963351: "I",
  ad422be9ccfd: "U",
  ad713ea9f567: "e",
  ae2b0f685deb: "d",
  ae30bbca3231: "á",
  ae932fed7a17: "4",
  aeeafaef1d75: "d",
  afaf927f84d7: "u",
  b13e78b4c830: "T",
  b168f72b6b0e: "6",
  b24a2df86f57: ",",
  b2ae70c08460: "e",
  b37ae4187c93: "T",
  b3f4ce45fe47: ".",
  b4a1ab85077c: "á",
  b511fa02b18f: "f",
  b5dfc373693d: "O",
  b683e87ee11d: "L",
  b72c93cfbafe: "2",
  b7419f3b4ed5: "8",
  b75397e0896d: "s",
  b7e644101467: "-",
  b9663fc049f5: "n",
  b9bc02ef946e: "B",
  b9f86770f8f5: "I",
  ba6e0e0570cd: "m",
  bbc9c77c4e19: "S",
  bcff5f18f664: "j",
  bd828cb6a0f3: "J",
  bdaa9a5ea9da: "'",
  bee60916bcd8: "4",
  c04704dc26e5: "9",
  c0d79ce0903c: ":",
  c33b640ca708: "w",
  c45cc135f921: "8",
  c61bc80ff485: "-",
  c7bcff597677: "F",
  c8b0d56f6683: "/",
  c96bd416fbf6: "7",
  cb41a02dd4b5: "4",
  cd36f543ca6e: "h",
  ce81a8701804: "5",
  cf82e9521f26: "é",
  d0244f7c2c26: "r",
  d04ea7ef62c3: "8",
  d1082cad6616: "5",
  d11cfea952bf: ".",
  d23e2b9fd6a0: "S",
  d266860f6a9c: "X",
  d4451eb6f7e3: "g",
  d5186fcb98fb: "'",
  d5c866aa5b23: "m",
  d6b5b36c7484: "E",
  d6c623b0b6e5: "8",
  d741097cd8da: ".",
  d771c0ec4141: "V",
  d779956d629f: "n",
  d8bd0ee85acf: "I",
  da07d98458d7: "$",
  dbef87e50b72: "á",
  dc98427f371d: "g",
  dcabbe455993: "G",
  dd44974203cb: "ú",
  dd7f8f3dbc99: "C",
  de12a884268b: "•",
  deefb4289fdd: "5",
  dfb6f98b4c39: "í",
  dff932e1aeec: "Y",
  e13d106a946f: "C",
  e1baabb6fd05: ")",
  e27427f2d1de: "M",
  e293757f234a: "e",
  e301ea977be3: "(",
  e3470b75a96d: "o",
  e4ac889bccb8: "q",
  e58d0066befe: "5",
  e7264806ae76: "'",
  e8d6a6738dbb: "g",
  e90f4d874d8c: "O",
  e9546966ff6d: "'",
  e97889022584: ".",
  eaf811be8b03: "I",
  eb9e9882f038: "É",
  ebcdde0b9749: "S",
  ec344dda4c4f: "r",
  ee1f5924e107: "Ó",
  ee88f825cd1b: "S",
  eebaf8508daf: "0",
  efb57254068c: "N",
  f17b3903de60: "p",
  f1a2a1554d7d: "O",
  f23210ceb16b: "5",
  f255ea4b9dbf: "9",
  f2cbc3f5e633: "B",
  f319f61b597e: "a",
  f4d840e5a55c: "2",
  f6879d0a700b: "J",
  f6a52ad1fc9e: "á",
  f6f5c2b967db: "7",
  f78bb218964c: "1",
  f791d2a8d117: "S",
  f8b8f5b1f890: "S",
  fa18273d2f35: "1",
  fa5da5bb1949: "O",
  fac157866490: "B",
  fbc7c0880dc6: "á",
  fc1ca090e792: "E",
  fc52d9148ffe: "y",
  fce1545ebae4: "t",
  fd8acdb7c011: "1",
  fdb539f08972: "1",
  fdbf177fce32: "r",
  febc5390f1a7: "C",
  ff707648348c: "•",
  ff752430c535: "2",
  ffbe1d2cc02a: "8",
  ffe4b31cd514: "O",
};

interface CroppedMask {
  hash: string;
  minX: number;
  maxX: number;
}

export function hashCropped1BitMask(width: number, height: number, data: Uint8Array): CroppedMask | undefined {
  const bytesPerRow = Math.ceil(width / 8);
  if (data.length !== bytesPerRow * height) return undefined;

  const getBit = (x: number, y: number): number => {
    const byte = data[y * bytesPerRow + (x >> 3)] ?? 0;
    return (byte >> (7 - (x & 7))) & 1;
  };

  let ones = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      ones += getBit(x, y);
    }
  }
  const inkBit = ones < (width * height) / 2 ? 1 : 0;

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (getBit(x, y) === inkBit) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return undefined;

  const iw = maxX - minX + 1;
  const ih = maxY - minY + 1;
  const cropped = new Uint8Array(iw * ih);
  let idx = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      cropped[idx++] = getBit(x, y) === inkBit ? 1 : 0;
    }
  }

  const hash = createHash("sha256").update(`${iw}x${ih}:`).update(cropped).digest("hex").slice(0, 12);
  return { hash, minX, maxX };
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function isMatrix6(value: unknown): value is Matrix6 {
  return Array.isArray(value) && value.length === 6 && value.every((n) => typeof n === "number");
}

interface MaskImageObj {
  width: number;
  height: number;
  data: Uint8Array;
}

function isMaskImageObj(value: unknown): value is MaskImageObj {
  return (
    typeof value === "object" &&
    value !== null &&
    "width" in value &&
    typeof value.width === "number" &&
    "height" in value &&
    typeof value.height === "number" &&
    "data" in value &&
    value.data instanceof Uint8Array
  );
}

interface PositionedGlyph {
  left: number;
  right: number;
  y: number;
  ch: string;
}

/**
 * Extract bold text rendered as 1-bit ImageMask XObjects on a page and group adjacent glyphs
 * into positioned PdfTextItems aligned with the regular text baseline.
 */
export function extractImageMaskTextItems(
  fnArray: readonly number[],
  argsArray: readonly unknown[],
  getObj: (id: string) => unknown,
): PdfTextItem[] {
  const hasMasks = fnArray.includes(OPS.paintImageMaskXObject);
  if (!hasMasks) return [];

  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  const stack: Matrix6[] = [];
  const glyphs: PositionedGlyph[] = [];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];

    if (fn === OPS.save) {
      stack.push([...ctm]);
      continue;
    }
    if (fn === OPS.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      continue;
    }
    if (fn === OPS.transform && isMatrix6(args)) {
      ctm = multiplyMatrix(ctm, args);
      continue;
    }
    if (fn !== OPS.paintImageMaskXObject || !Array.isArray(args)) continue;

    const rawArg: unknown = args[0];
    const resolved: unknown =
      typeof rawArg === "object" && rawArg !== null && "data" in rawArg && typeof rawArg.data === "string"
        ? getObj(rawArg.data)
        : rawArg;

    if (!isMaskImageObj(resolved)) continue;
    const cropped = hashCropped1BitMask(resolved.width, resolved.height, resolved.data);
    if (!cropped) continue;
    const ch = BANCANET_GLYPH_MAP[cropped.hash];
    if (!ch) continue;

    const scaleX = ctm[0] / resolved.width;
    const left = ctm[4] + cropped.minX * scaleX;
    const right = ctm[4] + (cropped.maxX + 1) * scaleX;

    // ImageMask glyphs include ~10pt of bottom padding relative to regular text baselines
    glyphs.push({ left, right, y: ctm[5] + 10, ch });
  }

  if (glyphs.length === 0) return [];

  // Group glyphs into rows by y (4.5pt tolerance keeps descenders like p, g, y, and commas on the same line)
  const rows: { y: number; items: PositionedGlyph[] }[] = [];
  for (const glyph of glyphs) {
    const row = rows.find((entry) => Math.abs(entry.y - glyph.y) <= 4.5);
    if (row) row.items.push(glyph);
    else rows.push({ y: glyph.y, items: [glyph] });
  }

  const textItems: PdfTextItem[] = [];
  for (const row of rows) {
    const ordered = row.items.toSorted((a, b) => a.left - b.left);
    let tokenStart = ordered[0];
    if (!tokenStart) continue;
    let buf = tokenStart.ch;
    let prevRight = tokenStart.right;

    for (let i = 1; i < ordered.length; i++) {
      const curr = ordered[i];
      if (!curr) continue;
      const inkGap = curr.left - prevRight;
      if (inkGap > 8) {
        textItems.push({
          text: buf,
          x: tokenStart.left,
          y: row.y,
          width: Math.max(1, prevRight - tokenStart.left),
          height: 8,
        });
        tokenStart = curr;
        buf = curr.ch;
      } else {
        const isTightNumericOrDate = /[\d.,$-]$/.test(buf) && /^[\d.,-]$/.test(curr.ch);
        const spaceThreshold = isTightNumericOrDate ? 3.5 : 2.0;
        if (inkGap > spaceThreshold) buf += " ";
        buf += curr.ch;
      }
      prevRight = Math.max(prevRight, curr.right);
    }
    textItems.push({
      text: buf,
      x: tokenStart.left,
      y: row.y,
      width: Math.max(1, prevRight - tokenStart.left),
      height: 8,
    });
  }

  return textItems;
}
