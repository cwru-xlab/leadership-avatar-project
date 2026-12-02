/** Focused static-PDF interview-panel coverage. Run: npx tsx scripts/verify-mode-report-pdf.ts */
import { interviewPdfModePanels } from "../lib/report/pdf-mode-panels";
import type { ReportDTO } from "../lib/report/dto";

let failures = 0;
function check(name: string, condition: boolean) {
  if (condition) console.log(`  ok   ${name}`);
  else { failures += 1; console.log(`  FAIL ${name}`); }
}

const base = {
  id: "00000000-0000-4000-8000-000000000001", typeSlug: "consulting", title: null,
  status: "READY", turnCount: 4, scores: {}, metrics: { cameraMode: null, visual: null, vocal: null, visualUnscored: null, vocalUnscored: null },
  terminationReason: null, terminationAtSeconds: null, slideHighWaterMark: null, slideReveals: null, timeBudgetSeconds: null,
  elapsedSeconds: 60, reportStructured: null, reportMarkdown: null, failureReason: null, evalModel: null,
  startedAt: "2026-01-01T00:00:00.000Z", completedAt: "2026-01-01T00:01:00.000Z",
};

const problemReport = {
  ...base,
  input: { kind: "interview", problem: { prompt: "Estimate demand", processFramework: [{ id: "frame", label: "Frame" }] } },
  outcome: { processSteps: [{ label: "Clarify", status: "complete" }] },
} as unknown as ReportDTO;

const panels = interviewPdfModePanels(problemReport);
check("problem interview emits The problem", panels.some((panel) => panel.title === "The problem"));
check("problem interview emits readable prompt data", panels.some((panel) => panel.entries.some((entry) => entry.value === "Estimate demand")));
check("problem interview emits process steps", panels.some((panel) => panel.title === "Process steps"));

const nonInterview = { ...problemReport, input: { kind: "networking", goal: "Learn", personaSource: "character" } } as unknown as ReportDTO;
check("non-interview input cannot emit PDF mode panels", interviewPdfModePanels(nonInterview).length === 0);

console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
