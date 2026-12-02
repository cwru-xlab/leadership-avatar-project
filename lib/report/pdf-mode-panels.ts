import type { ReportDTO } from "@/lib/report/dto";

export type PdfModePanel = {
  title: string;
  entries: Array<{ label: string; value: string }>;
};

function text(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function label(key: string) {
  return key.replace(/([A-Z])/g, " $1").replace(/[_-]+/g, " ").replace(/^./, (character) => character.toUpperCase());
}

/** Turns problem-session evidence into deterministic, readable static PDF rows. */
function evidence(value: unknown, prefix = "", depth = 0): Array<{ label: string; value: string }> {
  if (depth > 4 || value == null) return [];
  const scalar = text(value);
  if (scalar !== null) return [{ label: prefix || "Detail", value: scalar }];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => evidence(item, `${prefix || "Item"} ${index + 1}`, depth + 1));
  }
  if (typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
    evidence(item, prefix ? `${prefix} · ${label(key)}` : label(key), depth + 1),
  );
}

function panel(title: string, value: unknown): PdfModePanel | null {
  const entries = evidence(value);
  return entries.length ? { title, entries } : null;
}

function problemPanels(report: ReportDTO): PdfModePanel[] {
  if (report.input?.kind !== "interview" || !report.input.problem) return [];
  return [
    panel("The problem", report.input.problem),
    panel("Process steps", report.outcome?.processSteps),
  ].filter((item): item is PdfModePanel => item !== null);
}

/**
 * Static counterpart to the post-interview report's mode-specific tab. The
 * export route admits only completed `input.kind === "interview"` reports;
 * this registry therefore never renders non-interview practice data.
 */
const INTERVIEW_PANEL_DISPATCH: Array<(report: ReportDTO) => PdfModePanel[]> = [problemPanels];

export function interviewPdfModePanels(report: ReportDTO): PdfModePanel[] {
  return INTERVIEW_PANEL_DISPATCH.flatMap((dispatch) => dispatch(report));
}
