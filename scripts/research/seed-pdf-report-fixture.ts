/**
 * DEV-ONLY: seed one synthetic report for manually checking the PDF download.
 *
 * This intentionally creates only a report owned by an existing local account;
 * it never creates users, reads imports, or touches downloaded database dumps.
 * Re-running it deletes only this account's earlier titles with PDF_FIXTURE_PREFIX,
 * then recreates the same synthetic report.
 *
 * Setup:
 *   1. Start the local database and seed/login account first.
 *   2. npx tsx --env-file=.env.local scripts/research/seed-pdf-report-fixture.ts [email]
 *   3. npm run dev
 *   4. Run the ignored local download check:
 *      E2E_BASE_URL=http://localhost:3000 npx playwright test e2e/pdf-report-download.local.spec.ts
 *
 * The report id and deliberately harmless Moments canary are written to
 * e2e/.pdf-report-fixture.json, which is ignored with the other local e2e files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { prisma } from "../../lib/prisma";

if (process.env.NODE_ENV === "production") {
  throw new Error("seed-pdf-report-fixture is development-only");
}

export const PDF_FIXTURE_PREFIX = "PDF export fixture";
export const PDF_MOMENTS_CANARY = "MOMENTS_CANARY_DO_NOT_EXPORT";
const EMAIL = process.argv[2] ?? "student@case.edu";
const OUT_PATH = resolve(process.cwd(), "e2e/.pdf-report-fixture.json");

const STRUCTURED_REPORT = {
  overall_summary:
    "This synthetic practice report demonstrates a clear recommendation, an explicit trade-off, and a focused next step. It contains no student transcript or customer data.",
  strengths: [
    {
      title: "Led with the recommendation",
      detail: "The response stated the proposed direction before explaining supporting evidence.",
      evidence: "I would start with the smaller pilot and measure adoption before expanding.",
      source: "conversation",
    },
    {
      title: "Named a measurable trade-off",
      detail: "The response balanced a quick launch against the need for reliable feedback.",
      evidence: "The pilot is faster, but we need a clear success threshold.",
      source: "conversation",
    },
  ],
  growth_areas: [
    {
      title: "Close with ownership",
      detail: "The response identified a next step but did not name the responsible role.",
      suggestion: "End by naming the owner, metric, and review date in one sentence.",
      timecodes: ["2:14"],
      source: "conversation",
      dimension: "content",
    },
    {
      title: "Make the metric concrete",
      detail: "The success threshold was described generally rather than as a number.",
      suggestion: "State the adoption target and the time window before recommending expansion.",
      timecodes: ["3:02"],
      source: "conversation",
      dimension: "behavioral",
    },
  ],
  category_notes: {
    visual: null,
    vocal: null,
    content: "The reasoning moved from recommendation to evidence to a decision gate.",
    behavioral: "The response stayed open to a smaller first step while protecting the learning goal.",
  },
  rubric_notes: [
    { item: "Content & Structure", note: "The recommendation was easy to locate and supported by a practical trade-off." },
    { item: "Behavioral & Mindset", note: "The response showed productive uncertainty rather than overclaiming." },
  ],
  practice_next: "For the next practice answer, end with one owned action, one measurable threshold, and one date to revisit the decision.",
};

async function main() {
  const user = await prisma.user.findUnique({ where: { email: EMAIL } });
  if (!user) throw new Error(`no local user found for ${EMAIL}; seed an account before running this script`);

  // Scope deletion to this fixture prefix and this one account. No production
  // data or arbitrary reports are ever selected or deleted by this helper.
  await prisma.interactionReport.deleteMany({
    where: { userId: user.id, title: { startsWith: PDF_FIXTURE_PREFIX } },
  });

  const completedAt = new Date();
  const startedAt = new Date(completedAt.getTime() - 16 * 60_000);
  const rawMomentsFixture = {
    excerpts: { 0: PDF_MOMENTS_CANARY },
    clock: { vocalShiftS: 0, visualShiftS: 0, vocalBasis: "unanchored", visualBasis: "capture-offset" },
  };
  const report = await prisma.interactionReport.create({
    data: {
      userId: user.id,
      typeSlug: "general",
      status: "READY",
      title: `${PDF_FIXTURE_PREFIX} — synthetic only`,
      inputSnapshot: {
        kind: "interview",
        interviewerAvatarId: null,
        interviewerName: "Practice facilitator",
        resumeId: null,
        resumeText: null,
        industry: "Education technology",
        roleTitle: "Product analyst",
        difficulty: "Medium",
        targetMinutes: 15,
        targetQuestionCount: 5,
        interviewerPersona: null,
      },
      scores: { visual: null, vocal: null, content: 4, behavioral: 4 },
      cameraMode: "OFF",
      visualUnscoredReason: "CAMERA_OFF_OPTOUT",
      vocalUnscoredReason: "TYPED_ONLY",
      reportStructured: STRUCTURED_REPORT,
      // Deliberately JSON-shaped fixture data. A PDF is a curated report, not a
      // transcript or raw payload export, so the verifier asserts this remains absent.
      reportMarkdown: JSON.stringify({ moments: rawMomentsFixture }),
      turnCount: 6,
      startedAt,
      completedAt,
    },
  });

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(
    OUT_PATH,
    JSON.stringify({ email: EMAIL, reportId: report.id, momentsCanary: PDF_MOMENTS_CANARY }, null, 2) + "\n",
  );
  console.log(JSON.stringify({ email: EMAIL, reportId: report.id, outPath: OUT_PATH }, null, 2));
  await prisma.$disconnect();
}

void main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect();
  process.exit(1);
});
