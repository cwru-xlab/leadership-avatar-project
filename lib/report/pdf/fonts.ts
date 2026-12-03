/**
 * Font registration for the static PDF export.
 *
 * WHY STATIC LOCAL TTF/OTF: `@react-pdf/font` resolves a non-URL `src` with
 * `fontkit.open(path)`, so the export embeds the same raw sfnt faces that are
 * checked into `assets/pdf-fonts/` — never the WOFF2 webfonts the browser
 * app loads, and never a network fetch at request time. A PDF `/FontFile2`
 * or `/FontFile3` stream requires raw sfnt data, and an export route must not
 * depend on an outbound HTTP call to render.
 *
 * WHY A FAMILY STACK RATHER THAN MANUAL FONT PICKING: react-pdf's
 * `fontSubstitution` layout engine walks a `fontFamily` array per code point
 * and picks the first family with a glyph for it (see
 * `@react-pdf/textkit`'s `pickFontFromFontStack`). Handing it a stack
 * therefore gets per-character script fallback inside a single run — strictly
 * better than the character-class regexes the previous pdf-lib renderer used,
 * which could only choose one face for a whole string.
 *
 * WHY THE STACK IS BUILT PER REPORT: each Noto CJK face is ~16MB and
 * `@react-pdf/layout`'s `fetchAssets` loads every family named in a
 * `fontFamily` array, whether or not a glyph needs it. Naming all three
 * unconditionally would read ~48MB of font data on every Latin export. So the
 * CJK and Devanagari families join the stack only when the report's own text
 * contains those scripts.
 */

import path from "node:path";

import { Font } from "@react-pdf/renderer";

const FONT_DIRECTORY = path.join(process.cwd(), "assets", "pdf-fonts");

const file = (name: string) => path.join(FONT_DIRECTORY, name);

/** Registered family names. Only a name in this map may enter a font stack. */
export const FAMILY = {
  /** Body and UI face. Public Sans regular with Noto Sans as its bold. */
  sans: "LA Sans",
  /** Newsreader — the product's Latin display face, for titles and figures. */
  display: "LA Display",
  /** IBM Plex Mono, for any verbatim/figure-aligned run. */
  mono: "LA Mono",
  devanagari: "LA Devanagari",
  japanese: "LA CJK JP",
  korean: "LA CJK KR",
  chinese: "LA CJK SC",
} as const;

export type FamilyName = (typeof FAMILY)[keyof typeof FAMILY];

/**
 * Scripts the export carries a dedicated face for. Latin needs no entry: the
 * base families cover it, and so do the Noto fallbacks.
 */
const SCRIPT_FACES = [
  { family: FAMILY.devanagari, pattern: /[ऀ-ॿ]/u },
  { family: FAMILY.japanese, pattern: /[぀-ヿ]/u },
  { family: FAMILY.korean, pattern: /[가-힯]/u },
  { family: FAMILY.chinese, pattern: /[㐀-鿿豈-﫿]/u },
] as const;

/**
 * `Font.register` appends to a family's source list, so registering twice in
 * one process would stack duplicate sources and make weight resolution depend
 * on call order. The font store is module-global and survives across
 * requests, so registration is done exactly once per family.
 */
const registered = new Set<string>();

function registerOnce(family: FamilyName, register: () => void) {
  if (registered.has(family)) return;
  register();
  registered.add(family);
}

function registerBaseFamilies() {
  registerOnce(FAMILY.sans, () =>
    Font.register({
      family: FAMILY.sans,
      fonts: [
        { src: file("PublicSans-Regular.ttf"), fontWeight: 400 },
        { src: file("NotoSans-Bold.ttf"), fontWeight: 700 },
      ],
    }),
  );
  registerOnce(FAMILY.display, () =>
    Font.register({
      family: FAMILY.display,
      src: file("Newsreader-Regular.ttf"),
      fontWeight: 400,
    }),
  );
  registerOnce(FAMILY.mono, () =>
    Font.register({
      family: FAMILY.mono,
      src: file("IBMPlexMono-Regular.ttf"),
      fontWeight: 400,
    }),
  );
}

function registerScriptFamily(family: FamilyName) {
  switch (family) {
    case FAMILY.devanagari:
      return registerOnce(family, () =>
        Font.register({
          family,
          fonts: [
            { src: file("NotoSansDevanagari-Regular.ttf"), fontWeight: 400 },
            { src: file("NotoSansDevanagari-Bold.ttf"), fontWeight: 700 },
          ],
        }),
      );
    // The Noto CJK families ship in their regular face only, to keep the
    // checked-in assets and the exported file manageable. A bold run in CJK
    // resolves back to the 400 source rather than failing to lay out.
    case FAMILY.japanese:
      return registerOnce(family, () =>
        Font.register({
          family,
          src: file("NotoSansCJKjp-Regular.otf"),
          fontWeight: 400,
        }),
      );
    case FAMILY.korean:
      return registerOnce(family, () =>
        Font.register({
          family,
          src: file("NotoSansCJKkr-Regular.otf"),
          fontWeight: 400,
        }),
      );
    case FAMILY.chinese:
      return registerOnce(family, () =>
        Font.register({
          family,
          src: file("NotoSansCJKsc-Regular.otf"),
          fontWeight: 400,
        }),
      );
    default:
      return undefined;
  }
}

/** The families a font stack needs so `text` has a glyph for every code point. */
export function scriptFamiliesFor(text: string): FamilyName[] {
  return SCRIPT_FACES.filter((face) => face.pattern.test(text)).map(
    (face) => face.family,
  );
}

/**
 * The font stacks one report's text needs, with every family in them
 * registered. Call once per document, before rendering.
 *
 * `body` leads with the sans face and `display` with Newsreader; both then
 * fall through the same script faces, so a CJK title and a CJK sentence pick
 * up the same fallback rather than one silently losing its glyphs.
 */
export function resolvePdfFonts(text: string): {
  body: FamilyName[];
  display: FamilyName[];
  mono: FamilyName[];
} {
  registerBaseFamilies();
  const scripts = scriptFamiliesFor(text);

  for (const family of scripts) registerScriptFamily(family);

  return {
    body: [FAMILY.sans, ...scripts],
    display: [FAMILY.display, FAMILY.sans, ...scripts],
    mono: [FAMILY.mono, FAMILY.sans, ...scripts],
  };
}

export type PdfFontStacks = ReturnType<typeof resolvePdfFonts>;

/** Test seam: forget what has been registered. Never call from app code. */
export function resetPdfFontRegistrationForTests() {
  registered.clear();
}
