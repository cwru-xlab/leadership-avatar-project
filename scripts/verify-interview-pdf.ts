/**
 * Regression coverage for the post-interview PDF export.
 * Run: npx tsx scripts/verify-interview-pdf.ts
 */
import { PDFDocument } from "pdf-lib";

import { buildInterviewReportPdf } from "../lib/report/pdf";
import { resolveCardState } from "../lib/report/score-card-state";
import type { ReportDTO } from "../lib/report/dto";

let failures = 0;

function check(name: string, condition: boolean) {
  if (condition) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`);
  }
}

const report = {
  id: "pdf-regression-test",
  typeSlug: "technical-coding",
  title: "A deliberately long interview report title that must stay inside the cover banner without colliding with the overview section",
  status: "READY",
  turnCount: 14,
  scores: {
    visual: 4,
    vocal: 3,
    content: 5,
    behavioral: 4,
    process_rigor: 5,
  },
  metrics: {
    cameraMode: "ON",
    visual: {
      eye_contact_pct: 72,
      camera_centered_pct: 88,
      face_presence_pct: 96,
      lighting_ok: true,
      posture_flags: ["multiple_faces_detected"],
      coverage: { capture_offset_s: 0, listening_samples: 90 },
      observations: {
        phone_visible_seconds: 18,
        posture_shoulder_tilt_deg: null,
        posture_forward_head_offset: null,
        episodes: [{ kind: "phone_visible", start_s: 120, end_s: 138 }],
      },
    },
    vocal: {
      words_per_minute: 142,
      filler_word_count: 6,
      filler_word_list: ["um", "like"],
      pause_count: 4,
      volume_consistency: 0.81,
      coverage: { spoken_seconds: 480, spoken_turns: 8 },
    },
    visualUnscored: null,
    vocalUnscored: null,
  },
  checkIn: {
    phone: { answer: "other", reason: "object", at: "2026-12-01T12:21:00.000Z" },
  },
  input: {
    kind: "interview",
    interviewerAvatarId: null,
    interviewerName: "山田 太郎",
    resumeId: null,
    resumeText: null,
    industry: "Technology",
    roleTitle: "सॉफ्टवेयर इंजीनियर",
    difficulty: "Medium",
    targetMinutes: 20,
    targetQuestionCount: 6,
    interviewerPersona: null,
  },
  reportStructured: {
    overall_summary: "候補者は構造化された回答を提供しました。They should continue connecting each example to the target role.",
    practice_next: "回答の最初に結論を述べ、その後に具体例と成果を簡潔に示す練習をしてください。",
    strengths: [{ title: "Clear structure", detail: "Responses used a useful situation-action-result sequence.", evidence: "I first clarified the constraint.", source: "conversation" }],
    growth_areas: [{ title: "Be more concise", detail: "Several answers repeated the setup before reaching the outcome.", suggestion: "Lead with the outcome.", timecodes: ["02:14"], source: "both" }],
    category_notes: { visual: "Camera framing was consistent.", vocal: "語彙は明確でした。", content: "The explanation connected trade-offs to the selected approach.", behavioral: "The response stayed constructive under follow-up questions." },
    rubric_notes: [{ item: "Process rigor", note: "Explained trade-offs before choosing an approach." }],
  },
  reportMarkdown: null,
  startedAt: "2026-12-01T12:00:00.000Z",
  completedAt: "2026-12-01T12:20:00.000Z",
  elapsedSeconds: 1200,
} as unknown as ReportDTO;

async function main() {
  console.log("1. Shared score-state semantics");
  check("speech-too-short suppresses an otherwise stale vocal score", resolveCardState("ON", "SPEECH_TOO_SHORT", 4) === "speech_too_short");
  check("legacy metrics preserve the not-yet-measured state", resolveCardState(null, null, null) === "not_yet_measured");

  console.log("\n2. PDF generation and multilingual fonts");
  const bytes = await buildInterviewReportPdf(report);
  check("returns a PDF header", new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-");
  const parsed = await PDFDocument.load(bytes);
  check("creates a readable PDF", parsed.getPageCount() >= 1);
  check("renders executive, delivery, and context sections across pages", parsed.getPageCount() >= 3);

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
