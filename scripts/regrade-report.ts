/**
 * Re-run the evaluator on a stored interview report (REAL model calls) and
 * print what it would write now. Nothing is persisted: the stored report is
 * left exactly as it is.
 *
 * Use it to check an evaluator prompt change against a real session without
 * re-running a live interview. Writes each run's scores and structured body to
 * <out-dir>/regrade-<n>.json.
 *
 * Needs DATABASE_URL, the S3 credentials and OPENAI_API_KEY. Run:
 *   npx tsx --env-file=.env.local scripts/regrade-report.ts <reportId> [runs] [out-dir] [transcript.json]
 *
 * A local dev session keeps its transcript in the dev server's memory, never
 * in S3, so pass it as a file (an InterviewTranscript JSON) to grade one.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { runEvaluation } from "../lib/engine/evaluation";
import {
  buildEvaluationContextForReport,
  resolveConfigForReport,
} from "../lib/engine/evaluation-runner";
import { vocalMetricsForEvaluator } from "../lib/engine/vocal-evidence";
import { formatTranscriptForEvaluator, type InterviewTranscript } from "../lib/interview/transcript";
import { resolveVisualOutcome, resolveVocalOutcome } from "../lib/metrics/coverage";
import { asVisualMetrics, asVocalMetrics } from "../lib/metrics/ingest";
import type { CameraMode } from "../lib/metrics/types";
import { prisma } from "../lib/prisma";
import { asInputSnapshot } from "../lib/report/snapshot";
import { s3Storage } from "../lib/s3-client";

async function main() {
  const [reportId, runsArg, outArg, transcriptFile] = process.argv.slice(2);
  if (!reportId) {
    console.error("usage: regrade-report.ts <reportId> [runs] [out-dir] [transcript.json]");
    process.exit(2);
  }
  const runs = Number(runsArg ?? 1);
  const outDir = outArg ?? ".";
  mkdirSync(outDir, { recursive: true });

  const report = await prisma.interactionReport.findUnique({ where: { id: reportId } });
  if (!report?.transcriptKey) throw new Error("report not found, or it has no interview transcript");

  const snapshot = asInputSnapshot(report.inputSnapshot);
  const resolved = await resolveConfigForReport(report.typeSlug, snapshot, report.userId);
  if (!resolved.ok) throw new Error(resolved.reason);

  const transcript: InterviewTranscript | null = transcriptFile
    ? JSON.parse(readFileSync(transcriptFile, "utf8"))
    : await s3Storage.getInterviewTranscript(report.userId, reportId);
  if (!transcript) throw new Error("transcript could not be read from storage");

  const visual = asVisualMetrics(report.visualMetrics);
  const vocal = asVocalMetrics(report.vocalMetrics);
  const cameraMode = (report.cameraMode as CameraMode | null) ?? "OFF";
  const evaluationContext = buildEvaluationContextForReport(resolved.config, snapshot, {
    reason: report.terminationReason,
    atSeconds: report.terminationAtSeconds,
  });

  for (let n = 1; n <= runs; n++) {
    const outcome = await runEvaluation({
      config: resolved.config,
      transcript: formatTranscriptForEvaluator(transcript),
      evaluationContext,
      metricsOutcome: {
        visualMetrics: resolveVisualOutcome(cameraMode, visual).scored ? visual : null,
        vocalMetrics:
          resolveVocalOutcome(vocal).scored && vocal ? vocalMetricsForEvaluator(vocal, transcript) : null,
      },
    });
    if (!outcome.ok) {
      console.error(`run ${n} failed: ${outcome.reason}`);
      continue;
    }
    const file = path.join(outDir, `regrade-${n}.json`);
    writeFileSync(
      file,
      JSON.stringify(
        {
          scores: outcome.result.scores,
          reportStructured: outcome.result.reportStructured,
          reportMarkdown: outcome.result.reportMarkdown,
        },
        null,
        1,
      ),
    );
    console.log(`run ${n}: ${JSON.stringify(outcome.result.scores)} -> ${file}`);
  }
  await prisma.$disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
