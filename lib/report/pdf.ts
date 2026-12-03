/**
 * Post-interview PDF export entry point.
 *
 * This is a thin adapter: the document itself is declared in
 * `lib/report/pdf/document.tsx` and rendered by `@react-pdf/renderer`, which
 * owns layout, flow, pagination and the repeating footer. Nothing here (or
 * under `lib/report/pdf/`) measures a string, tracks a y cursor or adds a
 * page by hand — that bookkeeping was the old pdf-lib renderer's entire
 * body, and every page break it got wrong.
 *
 * The exported text is real, selectable text in embedded static TTF/OTF
 * faces from `assets/pdf-fonts/`, not a rasterized image: readers can select
 * and search it, and assistive technology can read it.
 *
 * `.ts` rather than `.tsx` on purpose — this module is imported by the export
 * route and by verifier scripts, and its path is the stable contract. It
 * therefore composes the document with `createElement` instead of JSX.
 */

import type { ReportDTO } from "@/lib/report/dto";

import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";

import {
  InterviewReportDocument,
  withReportFonts,
  type ExtraSectionsBuilder,
} from "@/lib/report/pdf/document";

export type { ExtraSectionsBuilder } from "@/lib/report/pdf/document";
export type { DeliveryView } from "@/lib/report/pdf/sections";

/**
 * A static, accessible PDF treatment of a completed post-interview report.
 *
 * Renders the shared, general report sections. Moments is deliberately
 * omitted — see the note at the top of `lib/report/pdf/sections.tsx`.
 * Mode-specific and specialty panels are not rendered here; a caller that
 * needs them passes an `extraSections` builder (see `ExtraSectionsBuilder`).
 */
export async function buildInterviewReportPdf(
  report: ReportDTO,
  options: { extraSections?: ExtraSectionsBuilder } = {},
): Promise<Uint8Array> {
  // `renderToBuffer` resolves to a Node `Buffer`, which IS a `Uint8Array`.
  // The declared return type stays `Uint8Array` so callers keep treating the
  // bytes as a plain view (the export route already copies it into a fresh
  // ArrayBuffer before responding) rather than reaching for Buffer methods.
  const element = createElement(InterviewReportDocument, {
    report,
    extraSections: options.extraSections,
  });

  // `renderToBuffer` is declared as taking `ReactElement<DocumentProps>` — the
  // props of the `<Document>` element itself, not of a component that renders
  // one. Every prop on `DocumentProps` is optional, so a wrapper component's
  // props share none of them and TypeScript's weak-type check rejects the
  // call. The element is a valid document root; only the declared signature is
  // narrower than the runtime contract.
  //
  // The render has to start INSIDE `withReportFonts`, because that is the
  // synchronous window in which react-pdf walks the element tree and the
  // sections read the font stack. Awaiting the returned promise outside the
  // window is fine: by then every component has already rendered.
  return withReportFonts(report, () =>
    renderToBuffer(element as unknown as Parameters<typeof renderToBuffer>[0]),
  );
}
