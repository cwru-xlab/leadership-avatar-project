/**
 * The interview report document — the single place the export's page shape,
 * section order and extension seam are declared.
 *
 * Everything about flow is react-pdf's job. `<Page wrap>` paginates the
 * content automatically, each section declares its own keep-together rules
 * (`wrap={false}`, `minPresenceAhead`), and `<PageFooter fixed>` repeats on
 * every page with a page number react-pdf supplies after pagination. No module
 * under `lib/report/pdf/` measures a string or advances a y cursor.
 */

import type { ReportDTO } from "@/lib/report/dto";

import React, { type ReactNode } from "react";
import { Document, Page, StyleSheet } from "@react-pdf/renderer";

import { resolvePdfFonts } from "./fonts";
import { PageFooter, withPdfFonts } from "./primitives";
import {
  SpecialtyReportPdfLead,
  SpecialtyReportPdfSections,
} from "./specialty-sections";
import {
  CategoryNotesSection,
  CheckInDisclosureSection,
  CoverBanner,
  DeliverySection,
  EvaluatorSummarySection,
  ExecutiveOverviewSection,
  GlanceSection,
  GrowthAreasSection,
  RubricNotesSection,
  ReportDetailsSection,
  StatisticsSection,
  StrengthsSection,
  coverEyebrow,
  reportTextCorpus,
  resolveDeliveryView,
  type DeliveryView,
} from "./sections";
import { COLOR, PAGE, SIZE } from "./tokens";

/**
 * The repeating footer. An interview report keeps its shipped wording; other
 * supported modes say "practice report", since the renderer now serves every
 * mode `reportExportPolicy` admits.
 */
function footerLabel(report: ReportDTO): string {
  return report.input?.kind === "interview"
    ? "Leadership Avatar · Interview report"
    : "Leadership Avatar · Practice report";
}

const styles = StyleSheet.create({
  page: {
    backgroundColor: COLOR.white,
    color: COLOR.ink,
    fontSize: SIZE.body,
    paddingTop: PAGE.paddingTop,
    paddingBottom: PAGE.paddingBottom,
    paddingHorizontal: PAGE.margin,
  },
});

/**
 * THE EXTENSION SEAM.
 *
 * Mode-specific and specialty panels are rendered by passing a builder here;
 * this module never learns a practice type, an engine mode or a
 * `report.input.problem` shape. A builder receives the report plus the
 * already-resolved delivery view (so a panel cannot recompute check-in hiding
 * and disagree with Delivery about what the student denied) and returns PDF
 * elements appended after the shared sections, in order.
 *
 * Rules for whatever fills this seam:
 * - Return react-pdf elements built from `./primitives`. Do not introduce a
 *   second layout vocabulary, and do not import `pdf-lib`.
 * - Narrow stored JSON through its own validated reader before rendering it.
 *   Walking an arbitrary object and printing whatever scalars fall out is the
 *   pattern this migration removed: it leaks fields nobody vetted for a
 *   student-facing artifact, its row labels are derived from storage key
 *   names, and it silently changes output whenever a stored shape changes.
 * - A panel with nothing to say returns nothing. It never renders an empty
 *   heading.
 */
export type ExtraSectionsBuilder = (context: {
  report: ReportDTO;
  view: DeliveryView;
}) => ReactNode;

export type InterviewReportDocumentProps = {
  report: ReportDTO;
  /** See `ExtraSectionsBuilder`. Omitted means shared sections only. */
  extraSections?: ExtraSectionsBuilder;
};

/**
 * Register this report's faces and run `render` with its font stack active.
 *
 * This wraps the RENDER CALL, not the document component: react-pdf renders
 * the tree inside `pdf(element)`, which runs after a component's own body has
 * already returned, so installing the stack in `InterviewReportDocument`
 * would restore it before the first section ever read it. `render` must be
 * synchronous for the same reason the module value is sound at all — see the
 * note at the top of `./primitives`. Callers await the promise it returns
 * after the render window has closed.
 */
export function withReportFonts<T>(report: ReportDTO, render: () => T): T {
  // Resolved once, from the whole report's text, so every page of this
  // document lays out against the same font stack.
  return withPdfFonts(resolvePdfFonts(reportTextCorpus(report)), render);
}

export function InterviewReportDocument({
  report,
  extraSections,
}: InterviewReportDocumentProps) {
  const view = resolveDeliveryView(report);

  return (
    <Document
      author="Leadership Avatar"
      creator="Leadership Avatar"
      language="en"
      subject={coverEyebrow(report)}
      title={footerLabel(report)}
    >
      <Page wrap size="LETTER" style={styles.page}>
        <PageFooter label={footerLabel(report)} />
        <CoverBanner report={report} />
        {/* IN FLOW, BEFORE THE SCORES. The practice-only disclaimer and the
            named early-end outcome are not analysis: behind a later section
            a student could read the whole export without meeting them. */}
        <SpecialtyReportPdfLead report={report} />
        <GlanceSection report={report} />
        <ExecutiveOverviewSection report={report} />
        <ReportDetailsSection report={report} />
        <EvaluatorSummarySection report={report} />
        <StrengthsSection report={report} />
        <GrowthAreasSection report={report} />
        <StatisticsSection view={view} />
        <DeliverySection report={report} view={view} />
        <CategoryNotesSection report={report} view={view} />
        <RubricNotesSection report={report} />
        <CheckInDisclosureSection
          answers={report.checkIn}
          visual={view.rawVisual}
        />
        {/* Mode analysis. Every section self-nulls, so a report renders the
            families it has data for and nothing else. */}
        <SpecialtyReportPdfSections report={report} />
        {extraSections ? extraSections({ report, view }) : null}
      </Page>
    </Document>
  );
}
