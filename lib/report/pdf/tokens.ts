/**
 * CWRU / Leadership Avatar design tokens for the static PDF export.
 *
 * These mirror the browser brand tokens (`styles/brand.css` `--la-*` and the
 * `tailwind.config.mjs` `colors` block) so the export cannot drift from the
 * report page. Two deliberate differences:
 *
 * 1. The brand defines `--la-line` and `--la-muted` as *alpha* composites of
 *    Dark Blue (14% / 68%). The export page is always opaque white, so those
 *    two are pre-composited to hex here rather than relying on PDF alpha —
 *    the printed and on-screen results are identical and no transparency
 *    group is emitted.
 * 2. The page geometry (US Letter, point units) has no browser counterpart.
 *
 * Never hardcode a colour in a renderer module. Add it here instead.
 */

/** US Letter in PDF points, with the frame the automatic flow lays out into. */
export const PAGE = {
  width: 612,
  height: 792,
  /** Side gutter, also the content column's left edge. */
  margin: 42,
  /** First content row on a continuation page. */
  paddingTop: 36,
  /** Reserved band the fixed footer sits inside. */
  paddingBottom: 54,
} as const;

/** Usable text column width. */
export const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;

export const COLOR = {
  /** CWRU Blue — section titles, cover banner, figures. */
  blue: "#003071",
  /** Dark Blue — body copy. */
  ink: "#09143A",
  /** True Blue — bullets and non-text accents. */
  trueBlue: "#007AB8",
  /** Accent (`--la-accent`) — the rule under each section title. */
  orange: "#FF9239",
  /** Dark Blue at 68% on white (`--la-muted`). */
  muted: "#585E79",
  /** Dark Blue at 14% on white (`--la-line`). */
  line: "#DCDEE3",
  /** Light Blue wash for the callout panel. */
  paleBlue: "#EDF6FA",
  /** Level 4 green — a strong score label. */
  green: "#377E72",
  surface: "#FFFFFF",
  white: "#FFFFFF",
} as const;

/** Point sizes, named by role rather than by number. */
export const SIZE = {
  coverTitle: 25,
  coverEyebrow: 9,
  heading: 16,
  subheading: 11,
  figure: 28,
  statFigure: 18,
  body: 10.5,
  small: 9.5,
  label: 9,
  micro: 7.5,
  caption: 7.2,
} as const;

/** Vertical rhythm. Sections own their bottom spacing, never their top. */
export const SPACE = {
  sectionGap: 18,
  blockGap: 10,
  rowGap: 6,
  tight: 4,
} as const;

/** Label column width for a label/value row. */
export const LABEL_COLUMN = 136;
