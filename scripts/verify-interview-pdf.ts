/**
 * Semantic regression coverage for the post-interview PDF export.
 *
 * Run: npm run verify:interview-pdf
 * This is self-contained: it generates a sanitized synthetic report and does
 * not need a database, a dev server, or a downloaded SQL dump.
 */
import { PDFDocument } from "pdf-lib";

import { loadPdfjs } from "../lib/pdfjs-node";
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

const MOMENTS_CANARY = "MOMENTS_CANARY_DO_NOT_EXPORT";
const RAW_MOMENTS = {
  clock: { vocalShiftS: 7, visualShiftS: 11, vocalBasis: "aligned", visualBasis: "opening-line" },
  excerpts: { 0: MOMENTS_CANARY },
};
const RAW_MOMENTS_JSON = JSON.stringify(RAW_MOMENTS);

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
  reportMarkdown: RAW_MOMENTS_JSON,
  moments: RAW_MOMENTS,
  terminationReason: null,
  terminationAtSeconds: null,
  slideHighWaterMark: null,
  slideReveals: null,
  timeBudgetSeconds: null,
  failureReason: null,
  evalModel: null,
  startedAt: "2026-12-01T12:00:00.000Z",
  completedAt: "2026-12-01T12:20:00.000Z",
  elapsedSeconds: 1200,
} as unknown as ReportDTO;

async function extractSelectableText(bytes: Uint8Array) {
  const pdfjs = await loadPdfjs();
  const document = await pdfjs.getDocument({ data: bytes }).promise;
  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const content = await (await document.getPage(pageNumber)).getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item && typeof item.str === "string" ? item.str : ""))
        .join(" "),
    );
  }
  await document.destroy();
  return pages;
}

async function main() {
  console.log("1. Shared score-state semantics");
  check("speech-too-short suppresses an otherwise stale vocal score", resolveCardState("ON", "SPEECH_TOO_SHORT", 4) === "speech_too_short");
  check("legacy metrics preserve the not-yet-measured state", resolveCardState(null, null, null) === "not_yet_measured");

  console.log("\n2. PDF header and independent parsers");
  const bytes = await buildInterviewReportPdf(report);
  check("returns a PDF header", new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-");
  const pdfLibDocument = await PDFDocument.load(bytes);
  check("pdf-lib reads the generated PDF", pdfLibDocument.getPageCount() >= 1);

  const pages = await extractSelectableText(bytes);
  const text = pages.join("\n\f\n");
  check("pdfjs reads the generated PDF", pages.length === pdfLibDocument.getPageCount());
  check("flows across multiple pages", pages.length >= 3);
  check("has selectable text on every page", pages.every((page) => page.trim().length > 0));

  console.log("\n3. Curated report semantics");
  const expectedSections = [
    "Post-interview performance report",
    "Performance at a glance",
    "Executive overview",
    "Report details",
    "What worked well",
    "Opportunities to improve",
    "Statistics",
    "Delivery",
    "Rubric context",
  ];
  for (const section of expectedSections) {
    check(`selectable text includes ${section}`, text.includes(section));
  }
  const sectionPositions = expectedSections.map((section) => text.indexOf(section));
  check("sections remain in report order", sectionPositions.every((position, index) => index === 0 || position > sectionPositions[index - 1]));
  check("later report sections continue after the cover page", pages.slice(1).join(" ").includes("Executive overview"));

  console.log("\n4. PDF is not a Moments/raw-JSON export");
  check("excludes the injected Moments canary", !text.includes(MOMENTS_CANARY));
  check("excludes the injected raw Moments JSON", !text.includes(RAW_MOMENTS_JSON));
  check("does not render a Moments section", !text.includes("Moments"));

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
