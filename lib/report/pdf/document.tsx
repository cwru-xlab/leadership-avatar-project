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
import { PageFooter, PdfFontProvider } from "./primitives";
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
  reportTextCorpus,
  resolveDeliveryView,
  type DeliveryView,
} from "./sections";
import { COLOR, PAGE, SIZE } from "./tokens";

const FOOTER_LABEL = "Leadership Avatar · Interview report";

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

export function InterviewReportDocument({
  report,
  extraSections,
}: InterviewReportDocumentProps) {
  // Resolved once, from the whole report's text, so every page of this
  // document lays out against the same font stack.
  const fonts = resolvePdfFonts(reportTextCorpus(report));
  const view = resolveDeliveryView(report);

  return (
    <Document
      author="Leadership Avatar"
      creator="Leadership Avatar"
      language="en"
      subject="Post-interview performance report"
      title="Leadership Avatar interview report"
    >
      <PdfFontProvider fonts={fonts}>
        <Page wrap size="LETTER" style={styles.page}>
          <PageFooter label={FOOTER_LABEL} />
          <CoverBanner report={report} />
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
          {extraSections ? extraSections({ report, view }) : null}
        </Page>
      </PdfFontProvider>
    </Document>
  );
}
