/**
 * The shared layout vocabulary every PDF report section is built from.
 *
 * WHY THESE EXIST: react-pdf lays out and paginates automatically, so a
 * section only has to describe its content. Nothing in this file (or in any
 * section built on it) may measure text, track a cursor, add a page, or
 * decide where a page break falls — that is the renderer's job, and the whole
 * point of the migration off the hand-rolled pdf-lib writer.
 *
 * Keep-together rules are expressed declaratively instead:
 * - `wrap={false}` on a block that must never split (a card, one metric row).
 * - `minPresenceAhead` on a heading, so it cannot be orphaned at a page foot.
 *
 * Fonts reach every component through `usePdfFonts()` rather than as a prop
 * threaded through every section, because the stack is resolved once per
 * report (see `./fonts`) and every descendant needs the same one.
 *
 * WHY NOT REACT CONTEXT: this renderer runs inside a Next route handler, whose
 * module graph is built under the `react-server` export condition. React's
 * server build does not export `createContext` or `useContext` at all, so a
 * context here fails the route's webpack build outright — and the fix is NOT
 * to mark the renderer `"use client"`, because it must keep running on the
 * server (it reads font files from disk and returns bytes). Instead the stack
 * is held in a render-scoped module value, which is sound for a specific,
 * checked reason: react-pdf renders the whole element tree SYNCHRONOUSLY
 * inside `pdf(element)` before that call returns, and Node runs one tree at a
 * time, so no await point and no second document can interleave between
 * `withPdfFonts` activating the stack and the last component reading it.
 * `withPdfFonts` restores the previous value in a `finally`, so a throw cannot
 * leave a stale stack behind for the next report.
 */

import React, { type ReactNode } from "react";
import { StyleSheet, Text, View } from "@react-pdf/renderer";

import { resolvePdfFonts, type PdfFontStacks } from "./fonts";
import {
  COLOR,
  CONTENT_WIDTH,
  LABEL_COLUMN,
  PAGE,
  SIZE,
  SPACE,
} from "./tokens";

let activeStacks: PdfFontStacks | null = null;

/**
 * For a component rendered outside `withPdfFonts` — a verifier exercising one
 * section in isolation, say. It REGISTERS the Latin faces rather than merely
 * naming them: react-pdf throws `Font family not registered` for a family it
 * has no source for, so returning bare names here would turn a stray render
 * into a crash. Latin-only by design; a report with CJK or Devanagari text
 * gets its script faces from `withReportFonts`, which sees the whole corpus.
 */
function fallbackStacks(): PdfFontStacks {
  return resolvePdfFonts("");
}

/**
 * Render `build()` with `fonts` as the active stack. Synchronous on purpose:
 * an async callback could suspend with the stack still installed and let a
 * second document observe it. See the note at the top of this file.
 */
export function withPdfFonts<T>(fonts: PdfFontStacks, build: () => T): T {
  const previous = activeStacks;

  activeStacks = fonts;
  try {
    return build();
  } finally {
    activeStacks = previous;
  }
}

export function usePdfFonts(): PdfFontStacks {
  return activeStacks ?? fallbackStacks();
}

/**
 * Vertical space a heading must have below it before react-pdf will leave it
 * on the current page: its own height plus a line or two of content. Without
 * it a section title can strand at a page foot with its body overleaf.
 */
const HEADING_PRESENCE = 46;

const styles = StyleSheet.create({
  section: { marginBottom: SPACE.sectionGap },
  heading: { fontSize: SIZE.heading, color: COLOR.blue },
  headingRule: {
    width: 28,
    height: 2.5,
    backgroundColor: COLOR.orange,
    marginTop: 5,
  },
  subheading: {
    fontSize: SIZE.subheading,
    color: COLOR.blue,
    marginBottom: SPACE.rowGap,
  },
  paragraph: {
    fontSize: SIZE.body,
    color: COLOR.ink,
    lineHeight: 1.42,
    marginBottom: SPACE.blockGap,
  },
  labeledRow: { flexDirection: "row", marginBottom: SPACE.rowGap },
  labeledLabel: {
    width: LABEL_COLUMN,
    fontSize: SIZE.label,
    color: COLOR.muted,
  },
  labeledValue: {
    flex: 1,
    fontSize: SIZE.label,
    color: COLOR.ink,
    lineHeight: 1.4,
  },
  bullet: { flexDirection: "row", marginBottom: SPACE.blockGap },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: COLOR.trueBlue,
    marginTop: 4,
    marginRight: 9,
  },
  bulletBody: { flex: 1 },
  bulletTitle: { fontSize: SIZE.body, color: COLOR.ink, lineHeight: 1.35 },
  callout: {
    flexDirection: "row",
    backgroundColor: COLOR.paleBlue,
    marginBottom: SPACE.sectionGap,
  },
  calloutStripe: { width: 4, backgroundColor: COLOR.orange },
  calloutBody: { flex: 1, paddingVertical: 12, paddingHorizontal: 16 },
  calloutLabel: {
    fontSize: SIZE.label,
    color: COLOR.blue,
    marginBottom: SPACE.rowGap,
  },
  cardGrid: { flexDirection: "row", flexWrap: "wrap", gap: SPACE.blockGap },
  card: {
    width: (CONTENT_WIDTH - SPACE.blockGap) / 2,
    borderWidth: 0.8,
    borderColor: COLOR.line,
    backgroundColor: COLOR.surface,
    padding: 10,
  },
  cardLabel: { fontSize: 8.5, color: COLOR.muted, marginBottom: SPACE.tight },
  figureRow: { flexDirection: "row", alignItems: "baseline" },
  cardNote: {
    fontSize: SIZE.caption,
    color: COLOR.muted,
    marginTop: SPACE.tight,
    lineHeight: 1.3,
  },
  footer: {
    position: "absolute",
    left: PAGE.margin,
    right: PAGE.margin,
    bottom: 18,
    borderTopWidth: 0.6,
    borderTopColor: COLOR.line,
    paddingTop: 7,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  footerText: { fontSize: SIZE.label, color: COLOR.muted },
});

/**
 * Normalizes report prose for the export: CRLF to LF, and the curly quotes,
 * apostrophes and dashes the evaluator writes folded to their ASCII forms.
 *
 * Unlike the previous pdf-lib renderer, this is cosmetic rather than load
 * bearing — the embedded Noto faces do have glyphs for U+2018-U+2014, so
 * nothing breaks if a caller skips it. It stays so a report reads the same
 * in the export as it did on the page.
 */
export function cleanPdfText(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .trim();
}

/**
 * A titled block of content. Owns its bottom spacing; never its top.
 *
 * The spacing is a separate empty View after the block, not a margin on it:
 * with `marginBottom` on the wrapping View, react-pdf moved any section that
 * did not fit the rest of the page to the next page whole, leaving most of a
 * page blank before a long "What worked well" or "Statistics". On 2026-12-03,
 * across twelve report types, two came out a page shorter and none longer.
 * The wrapper stays so a short section's trailing caption keeps its section;
 * dropping it stranded one on a page of its own. A heading can still land at
 * a page foot: `minPresenceAhead` does not take effect here.
 */
export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <>
      <View>
        <Heading>{title}</Heading>
        {children}
      </View>
      <View style={styles.section} />
    </>
  );
}

export function Heading({ children }: { children: string }) {
  const fonts = usePdfFonts();

  return (
    <View
      minPresenceAhead={HEADING_PRESENCE}
      style={{ marginBottom: SPACE.blockGap }}
      wrap={false}
    >
      <Text style={[styles.heading, { fontFamily: fonts.display }]}>
        {children}
      </Text>
      <View style={styles.headingRule} />
    </View>
  );
}

export function Subheading({ children }: { children: string }) {
  const fonts = usePdfFonts();

  return (
    <Text
      minPresenceAhead={30}
      style={[styles.subheading, { fontFamily: fonts.body, fontWeight: 700 }]}
    >
      {children}
    </Text>
  );
}

export type ParagraphTone = "body" | "muted" | "display";

const TONE: Record<ParagraphTone, { color: string; size: number }> = {
  body: { color: COLOR.ink, size: SIZE.body },
  muted: { color: COLOR.muted, size: SIZE.small },
  display: { color: COLOR.ink, size: SIZE.body },
};

export function Paragraph({
  children,
  tone = "body",
  indented = false,
  flush = false,
}: {
  children: string;
  tone?: ParagraphTone;
  indented?: boolean;
  /**
   * Drop the block's bottom margin. For the last paragraph inside a container
   * that already owns its own bottom spacing — react-pdf does not collapse
   * adjacent margins, so without this the two stack.
   */
  flush?: boolean;
}) {
  const fonts = usePdfFonts();
  const { color, size } = TONE[tone];

  return (
    <Text
      style={[
        styles.paragraph,
        {
          color,
          fontSize: size,
          fontFamily: tone === "display" ? fonts.display : fonts.body,
          marginLeft: indented ? 14 : 0,
          ...(flush ? { marginBottom: 0 } : {}),
        },
      ]}
    >
      {children}
    </Text>
  );
}

/** One label/value row. Never splits: a wrapped value stays with its label. */
export function LabeledRow({ label, value }: { label: string; value: string }) {
  const fonts = usePdfFonts();

  return (
    <View style={styles.labeledRow} wrap={false}>
      <Text
        style={[
          styles.labeledLabel,
          { fontFamily: fonts.body, fontWeight: 700 },
        ]}
      >
        {label}
      </Text>
      <Text style={[styles.labeledValue, { fontFamily: fonts.body }]}>
        {value}
      </Text>
    </View>
  );
}

/**
 * A finding: bold lede, its detail, and an optional attribution tail. The
 * body wraps and may break across pages; the dot stays with its first line.
 */
export function Bullet({
  title,
  detail,
  tail,
}: {
  title: string;
  detail?: string | null;
  tail?: string | null;
}) {
  const fonts = usePdfFonts();

  return (
    <View style={styles.bullet}>
      <View style={styles.bulletDot} />
      <View style={styles.bulletBody}>
        <Text
          style={[
            styles.bulletTitle,
            { fontFamily: fonts.body, fontWeight: 700 },
          ]}
        >
          {title}
        </Text>
        {detail ? <Paragraph flush={!tail}>{detail}</Paragraph> : null}
        {tail ? (
          <Paragraph flush tone="muted">
            {tail}
          </Paragraph>
        ) : null}
      </View>
    </View>
  );
}

/**
 * The accented panel the report uses for its single "do this next" line. It
 * wraps rather than refusing to split, so a long one cannot push a whole
 * page's worth of whitespace ahead of itself.
 */
export function Callout({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  const fonts = usePdfFonts();

  return (
    <View style={styles.callout}>
      <View style={styles.calloutStripe} />
      <View style={styles.calloutBody}>
        <Text
          style={[
            styles.calloutLabel,
            { fontFamily: fonts.body, fontWeight: 700 },
          ]}
        >
          {label}
        </Text>
        <Text
          style={{
            fontSize: SIZE.body,
            color: COLOR.ink,
            fontFamily: fonts.display,
            lineHeight: 1.4,
          }}
        >
          {children}
        </Text>
      </View>
    </View>
  );
}

/** A two-up grid of equal cards. Each child must be a `Card`. */
export function CardGrid({ children }: { children: ReactNode }) {
  return <View style={styles.cardGrid}>{children}</View>;
}

export function Card({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const fonts = usePdfFonts();

  return (
    <View style={styles.card} wrap={false}>
      <Text
        style={[styles.cardLabel, { fontFamily: fonts.body, fontWeight: 700 }]}
      >
        {label}
      </Text>
      {children}
    </View>
  );
}

/** A big figure with its unit and an optional qualifier beside it. */
export function Figure({
  value,
  unit,
  qualifier,
  qualifierColor = COLOR.blue,
  size = SIZE.statFigure,
}: {
  value: string;
  unit?: string | null;
  qualifier?: string | null;
  qualifierColor?: string;
  size?: number;
}) {
  const fonts = usePdfFonts();

  return (
    <View style={styles.figureRow}>
      <Text
        style={{ fontSize: size, color: COLOR.blue, fontFamily: fonts.display }}
      >
        {value}
      </Text>
      {unit ? (
        <Text
          style={{
            fontSize: 8,
            color: COLOR.muted,
            fontFamily: fonts.body,
            marginLeft: 4,
          }}
        >
          {unit}
        </Text>
      ) : null}
      {qualifier ? (
        <Text
          style={{
            fontSize: SIZE.label,
            color: qualifierColor,
            fontFamily: fonts.body,
            fontWeight: 700,
            marginLeft: 8,
          }}
        >
          {qualifier}
        </Text>
      ) : null}
    </View>
  );
}

export function CardNote({ children }: { children: string }) {
  const fonts = usePdfFonts();

  return (
    <Text style={[styles.cardNote, { fontFamily: fonts.body }]}>
      {children}
    </Text>
  );
}

/**
 * The repeating page footer. `fixed` puts it on every page and the `render`
 * callback supplies the page number react-pdf only knows after pagination —
 * which is exactly the bookkeeping the old renderer did by hand.
 */
export function PageFooter({ label }: { label: string }) {
  const fonts = usePdfFonts();

  return (
    <View fixed style={styles.footer}>
      <Text style={[styles.footerText, { fontFamily: fonts.body }]}>
        {label}
      </Text>
      <Text
        render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
        style={[styles.footerText, { fontFamily: fonts.body, fontWeight: 700 }]}
      />
    </View>
  );
}
