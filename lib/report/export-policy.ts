/**
 * THE ONE PLACE that decides whether a report may be exported as a PDF.
 *
 * WHY IT EXISTS: the capability used to be hardcoded twice — the export route
 * refused anything but `input.kind === "interview"`, and
 * `PracticeReportPage` repeated the same expression to decide whether to show
 * the Download button. Two copies of one rule drift: the button can offer a
 * download the route will 404, or the route can serve a mode no surface
 * offers. Both read this predicate instead.
 *
 * WHAT IT IS NOT: this is not a list of modes the product "likes". It is a
 * statement about what the RENDERER has a deliberate static equivalent for
 * (`lib/report/pdf/specialty-sections.tsx`). Adding a mode here without a
 * section for it ships an export that silently drops that mode's whole
 * report; leaving a supported mode out ships a download button that 404s.
 *
 * Browser report surfaces are unaffected. A mode that is not exportable keeps
 * every panel and tab it has — it simply has no download.
 *
 * Pure: no I/O, no React, no Prisma, so the route, the page and the verifier
 * can all call it.
 */

import type { ReportDTO } from "@/lib/report/dto";
import type { InputSnapshot } from "@/lib/report/snapshot";

/**
 * Input kinds the PDF renderer has an export-safe static equivalent for.
 *
 * Every kind in `InputSnapshot` is listed deliberately, with the section that
 * covers it:
 *
 * - `interview` — the shared sections, plus `ProblemInterviewPdfSection` for
 *   the problem-interview presets.
 * - `scenario` — `ScenarioSnapshotPdfSection` (name, cast and a
 *   criteria-applied indicator; never the brief or the criteria text).
 * - `difficult-conversation` — `ConversationEndPdfSection`,
 *   `DifficultConversationPdfSection`, and `PersonaModePdfSection` plus the
 *   practice-only disclaimer for the questioned-persona styles.
 * - `networking` — `NetworkingPdfSection`.
 * - `pitch` — `ElevatorPitchPdfSection`, `DeckTimelinePdfSection`,
 *   `NegotiationTriplePdfSection`, `DeckVerdictPdfSection`, and the early-end
 *   outcome plus disengagement signals.
 * - `technical-coding` — `TechnicalCodingPdfSection`. The model solution is
 *   owner-only and is not on the DTO, so it cannot reach the export.
 */
const EXPORTABLE_INPUT_KINDS = [
  "interview",
  "scenario",
  "difficult-conversation",
  "networking",
  "pitch",
  "technical-coding",
] as const satisfies readonly InputSnapshot["kind"][];

export type ExportableInputKind = (typeof EXPORTABLE_INPUT_KINDS)[number];

export function isExportableInputKind(
  kind: string | null | undefined,
): kind is ExportableInputKind {
  return (
    typeof kind === "string" &&
    (EXPORTABLE_INPUT_KINDS as readonly string[]).includes(kind)
  );
}

/**
 * Whether this report may be downloaded as a PDF.
 *
 * READY is required for the same reason the browser extras are gated on it: a
 * pending report has no scores, no outcome record and no graded process, so an
 * export would be a page of empty headings. A FAILED report has nothing to
 * render either.
 *
 * A report whose stored `inputSnapshot` did not narrow (`input === null`) is
 * NOT exportable: without a kind the renderer cannot tell which specialty
 * sections apply, and a legacy or corrupt row must degrade to "no download"
 * rather than to a half-empty document.
 */
export function canExportReportPdf(
  report: Pick<ReportDTO, "status" | "input"> | null | undefined,
): boolean {
  if (!report || report.status !== "READY") return false;

  return isExportableInputKind(report.input?.kind);
}

/** The 404 body the export route returns for a report it will not render. */
export const EXPORT_UNSUPPORTED_MESSAGE =
  "A completed practice report is required.";

/**
 * The download filename stem. Interview reports keep the stem they shipped
 * with so an existing bookmark or saved file keeps its name.
 */
export function reportExportFilename(
  report: Pick<ReportDTO, "input" | "completedAt" | "startedAt">,
): string {
  const date = (report.completedAt ?? report.startedAt).slice(0, 10);
  const stem =
    report.input?.kind === "interview"
      ? "leadership-avatar-interview-report"
      : "leadership-avatar-practice-report";

  return `${stem}-${date}.pdf`;
}
