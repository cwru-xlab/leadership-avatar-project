/**
 * DEV-ONLY: seed deterministic, sanitized, data-heavy READY reports for every
 * exportable ReportChrome/input family. This is a local validation aid, never
 * an import tool: it requires an explicit existing local user, refuses
 * production/non-local databases, only deletes this user's narrow title prefix,
 * and never reads SQL dumps, transcripts, or private user data.
 *
 * Run from a checkout with its own local env file (do not copy it here):
 *   npx tsx --env-file=/path/to/primary/repo/.env.local scripts/research/seed-pdf-report-fixture.ts student@case.edu
 *
 * The ignored e2e/.pdf-report-fixtures.json manifest is consumed by
 * e2e/pdf-report-download.local.spec.ts. Start the app against the same local
 * database, then run that intentionally ignored spec explicitly.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { prisma } from "../../lib/prisma";
import { getTechnicalAssignment } from "../../lib/technical-interview/assignments.server";
import { toPublicTechnicalAssignment } from "../../lib/technical-interview/types";

export const PDF_FIXTURE_PREFIX = "PDF export fixture";
export const PDF_MOMENTS_CANARY = "MOMENTS_CANARY_DO_NOT_EXPORT";
const OUT_PATH = resolve(process.cwd(), "e2e/.pdf-report-fixtures.json");
const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function requireLocalDatabase() {
  if (process.env.NODE_ENV === "production") throw new Error("seed-pdf-report-fixture is development-only");
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");
  let host: string;
  try { host = new URL(databaseUrl).hostname; } catch { throw new Error("DATABASE_URL must be a URL for a local database"); }
  if (!LOCAL_DB_HOSTS.has(host)) throw new Error(`refusing non-local database host: ${host}`);
}

const structured = (marker: string) => ({
  overall_summary: `Synthetic export validation marker ${marker}. The recommendation is specific, evidence-based, and safe to share.`,
  strengths: [
    { title: "Led with a decision", detail: "The response opened with a clear recommendation.", evidence: "Start with the smaller pilot.", source: "conversation" },
    { title: "Explained the trade-off", detail: "The response balanced speed with measurable learning.", evidence: "Set a success threshold before expanding.", source: "conversation" },
  ],
  growth_areas: [
    { title: "Name an owner", detail: "The next step did not identify accountable ownership.", suggestion: "Close with an owner, metric, and review date.", timecodes: ["02:14"], source: "conversation", dimension: "content" },
    { title: "Make the threshold concrete", detail: "The metric was directionally useful but not numerical.", suggestion: "State a target and time window.", timecodes: ["03:02"], source: "conversation", dimension: "behavioral" },
  ],
  category_notes: { visual: "Framing stayed steady.", vocal: "Pace was even.", content: "The reasoning connected recommendation, evidence, and decision gate.", behavioral: "Pushback was absorbed without defensiveness." },
  rubric_notes: [{ item: "Content & Structure", note: "The recommendation was easy to locate and supported by a practical trade-off." }],
  practice_next: "End the next response with one owner, one measurable threshold, and one review date.",
});

const metrics = {
  cameraMode: "ON", visualMetrics: { eye_contact_pct: 68, camera_centered_pct: 84, face_presence_pct: 93, lighting_ok: true, posture_flags: [], coverage: { capture_offset_s: 0, listening_samples: 70 }, observations: { phone_visible_seconds: 0, posture_shoulder_tilt_deg: null, posture_forward_head_offset: null, episodes: [] } },
  vocalMetrics: { words_per_minute: 131, filler_word_count: 3, filler_word_list: ["um"], pause_count: 2, volume_consistency: 0.77, coverage: { spoken_seconds: 420, spoken_turns: 9 } },
};

async function main() {
  requireLocalDatabase();
  const email = process.argv[2]?.trim();
  if (!email) throw new Error("pass an explicit existing local user email");
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new Error(`no local user found for ${email}; seed an account before running this script`);

  // This deliberately cannot affect any other account or title family.
  await prisma.interactionReport.deleteMany({ where: { userId: user.id, title: { startsWith: PDF_FIXTURE_PREFIX } } });
  const now = Date.now();
  const assignment = getTechnicalAssignment("longest-unique-window");
  if (!assignment) throw new Error("local technical assignment fixture is unavailable");

  const commonInterview = { kind: "interview", interviewerAvatarId: null, interviewerName: "Practice facilitator", resumeId: null, resumeText: null, industry: "Education technology", roleTitle: "Product analyst", difficulty: "Medium", targetMinutes: 20, targetQuestionCount: 6, interviewerPersona: null };
  const cases = [
    { label: "general-interview", typeSlug: "general", inputSnapshot: commonInterview, outcome: null },
    { label: "case-study", typeSlug: "case-study", inputSnapshot: { kind: "scenario", caseId: "pdf-case", caseName: "Clinic throughput review", background: "Synthetic scenario background for export validation only.", avatars: [{ name: "Dana Whitfield", role: "Operations director" }, { name: "Sam Ortiz", role: "Charge nurse" }], criteria: "Clarify constraints, propose a measurable decision." }, outcome: null },
    { label: "problem-interview", typeSlug: "consulting", inputSnapshot: { ...commonInterview, problem: { version: 1, questionId: "pdf-problem", frameworkKey: "case-structure", selectedAt: new Date(now).toISOString(), question: { id: "pdf-problem", title: "Regional clinic margin decline", prompt: "A three-site clinic group has lost four points of margin over two years. Find the driver.", family: "Profitability", difficulty: "Intermediate", source: "fixture" }, framework: { key: "case-structure", label: "Case structure", source: "fixture", steps: [{ key: "clarify", label: "Clarify the question", description: "" }, { key: "structure", label: "Structure the problem", description: "" }] }, state: { stage: "analysis", fitFollowUpsUsed: 0, promptPosed: true, revealedExhibits: [], nudgedSteps: [], lastNudgedTurnIndex: null }, events: [], exhibits: [] } }, outcome: { processSteps: [{ key: "clarify", status: "hit", evidenceQuote: "", timecodeSeconds: 62, note: "Restated the question before working." }, { key: "structure", status: "partly", evidenceQuote: "", timecodeSeconds: 124, note: "Branches overlapped." }] } },
    { label: "difficult-conversation", typeSlug: "difficult-conversation", inputSnapshot: { kind: "difficult-conversation", conversationId: "pdf-dc", conversationTitle: "Missed handoffs", source: "seeded", role: "Team lead", studentRole: "Peer", situation: "Two handoffs were missed last week.", sharedBackstory: "You have worked together for two years.", studentObjective: "Agree on a handoff checklist.", stakes: "A third miss escalates to the director.", difficulty: "guarded", avatarId: "pdf-avatar" }, outcome: { objectiveStatus: "partially_met", objectiveNote: "A checklist was discussed but not agreed.", inRoleReaction: "They felt blamed for a system problem.", conversationSteps: [{ key: "common_ground", status: "hit", evidenceQuote: "", timecodeSeconds: 60, note: "Opened on the shared goal." }, { key: "frame_concern", status: "missed", evidenceQuote: "", timecodeSeconds: 120, note: "The concern arrived as an accusation." }] } },
    { label: "persona", typeSlug: "clinical-communication", inputSnapshot: { kind: "difficult-conversation", conversationId: "pdf-persona", conversationTitle: "New diagnosis visit", source: "seeded", role: "Patient", studentRole: "Clinician", situation: "A new diagnosis is being explained.", sharedBackstory: "First visit since results returned.", studentObjective: "Check understanding before closing.", stakes: "The patient leaves with a treatment decision.", difficulty: "receptive", avatarId: "pdf-avatar", personaStyle: "clinical-communication", personaName: "R. Alvarez" }, outcome: { personaAnalysis: { version: 1, style: "clinical-communication", frameworkKey: "clinical-communication", model: "fixture", utterances: [], counts: { open_question: 6, closed_question: 2, teach_back: 1 }, metrics: [], steps: [{ key: "agenda", status: "hit", evidenceQuote: "", timecodeSeconds: 30, note: "Set the agenda before the news." }], facts: [{ id: "fact-1", label: "Lives alone since March", elicited: true }], cues: [{ id: "cue-1", label: "Worry about work", status: "acknowledged" }] } } },
    { label: "networking", typeSlug: "networking", inputSnapshot: { kind: "networking", personaSource: "character", characterId: "pdf-character", personaId: null, displayName: "Jordan Baptiste", goal: "Ask for an introduction to their data platform lead.", interviewerAvatarId: null, interviewerVoice: null, budgetSeconds: 900 }, outcome: { askMade: true, askOutcome: "deflected", commonGround: "Both worked on claims data migrations." } },
    { label: "elevator-pitch", typeSlug: "pitch-elevator", inputSnapshot: { kind: "pitch", pitchKind: "elevator", pitchSubject: "A triage scheduling tool", listenerKnowledge: "name-role", deckId: null, slideCount: null, askPriceUsd: null, askEquityPct: null, fairValueBand: null, firstTurnWindowSeconds: 20, budgetSeconds: 120, listenerPersona: null }, outcome: { earlyEndReasons: "The pitch had not reached an ask by the ninety-second mark." }, terminationReason: "pitch_too_long", terminationAtSeconds: 96 },
    { label: "deck-negotiation", typeSlug: "pitch-deck", inputSnapshot: { kind: "pitch", pitchKind: "deck", pitchSubject: "Triage scheduling", listenerKnowledge: "full-profile", deckId: "pdf-deck", slideCount: 9, askPriceUsd: 1_500_000, askEquityPct: 12, fairValueBand: { priceUsdMin: 900_000, priceUsdMax: 1_200_000, equityPctMin: 15, equityPctMax: 20 }, firstTurnWindowSeconds: 30, budgetSeconds: 1200, listenerPersona: null }, outcome: { dealReached: true, settledPriceUsd: 1_000_000, settledEquityPct: 18, negotiationNotes: "The round closed at the low end of the band." }, slideHighWaterMark: 6, slideReveals: [{ index: 0, atTurnIndex: 0, atElapsedSeconds: 12 }, { index: 3, atTurnIndex: 5, atElapsedSeconds: 240 }, { index: 6, atTurnIndex: 11, atElapsedSeconds: 735 }], timeBudgetSeconds: 1200 },
    { label: "deck-funding", typeSlug: "pitch-funding", inputSnapshot: { kind: "pitch", pitchKind: "deck", pitchSubject: "Clinic outreach program", listenerKnowledge: "name-role", deckId: "pdf-deck", slideCount: 5, askPriceUsd: null, askEquityPct: null, fairValueBand: null, firstTurnWindowSeconds: 30, budgetSeconds: 1200, listenerPersona: null, deckModeInputs: { mode: "pitch-funding", requestedAmountUsd: 250_000, useOfFunds: "Two outreach coordinators and a mobile unit lease." } }, outcome: { fundedAmountUsd: 150_000, fundingPosition: "partial", fundingRationale: "The coordinator roles were funded; the lease was not." }, slideHighWaterMark: 3, slideReveals: [{ index: 0, atTurnIndex: 0, atElapsedSeconds: 10 }, { index: 3, atTurnIndex: 5, atElapsedSeconds: 300 }], timeBudgetSeconds: 1200 },
    { label: "technical-coding", typeSlug: "technical-coding", inputSnapshot: { kind: "technical-coding", assignmentId: assignment.id, assignmentVersion: assignment.version, assignmentHash: assignment.contentHash, assignment: toPublicTechnicalAssignment(assignment), language: "python", runtimePolicyVersion: "1", selectedAt: new Date(now).toISOString(), requested: { topics: [], difficulty: null } }, outcome: { codingSteps: JSON.stringify([{ key: "clarify", status: "hit", evidenceQuote: "", timecodeSeconds: 42, note: "Clarified the empty input." }, { key: "complexity", status: "partly", evidenceQuote: "", timecodeSeconds: 210, note: "Named time but not space." }]) } },
  ];

  const reports = [] as Array<{ label: string; reportId: string; marker: string }>;
  for (let index = 0; index < cases.length; index += 1) {
    const fixture = cases[index];
    const marker = `PDF_MODE_${fixture.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const completedAt = new Date(now - index * 60_000);
    const report = await prisma.interactionReport.create({ data: {
      userId: user.id, typeSlug: fixture.typeSlug, status: "READY", title: `${PDF_FIXTURE_PREFIX} — ${fixture.label}`,
      inputSnapshot: fixture.inputSnapshot as object, scores: { visual: 4, vocal: 3, content: 4, behavioral: 4 },
      ...metrics, reportStructured: structured(marker) as object,
      // A deliberately raw Moments-shaped payload: exports must not reflect it.
      reportMarkdown: JSON.stringify({ moments: { excerpts: { 0: PDF_MOMENTS_CANARY } } }),
      outcome: fixture.outcome === null ? undefined : fixture.outcome as object, terminationReason: "terminationReason" in fixture ? fixture.terminationReason : null,
      terminationAtSeconds: "terminationAtSeconds" in fixture ? fixture.terminationAtSeconds : null,
      slideHighWaterMark: "slideHighWaterMark" in fixture ? fixture.slideHighWaterMark : null,
      slideReveals: "slideReveals" in fixture ? fixture.slideReveals as object : undefined,
      timeBudgetSeconds: "timeBudgetSeconds" in fixture ? fixture.timeBudgetSeconds : null,
      turnCount: 12, evalModel: "fixture", startedAt: new Date(completedAt.getTime() - 25 * 60_000), completedAt,
    } });
    reports.push({ label: fixture.label, reportId: report.id, marker });
  }

  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, JSON.stringify({ email, momentsCanary: PDF_MOMENTS_CANARY, reports }, null, 2) + "\n");
  console.log(JSON.stringify({ email, reportCount: reports.length, outPath: OUT_PATH, reports }, null, 2));
  await prisma.$disconnect();
}

void main().catch(async (error) => { console.error(error); await prisma.$disconnect(); process.exit(1); });
