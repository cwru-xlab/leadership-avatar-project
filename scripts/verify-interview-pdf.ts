/**
 * Regression coverage for the post-interview PDF export.
 * Run: npx tsx scripts/verify-interview-pdf.ts
 *
 * The export renders through `@react-pdf/renderer`, so these checks are
 * SEMANTIC rather than geometric: they read the text back out of the produced
 * PDF with pdfjs and assert on what a student can actually select, search and
 * have read aloud. Nothing here asserts a coordinate — the renderer owns
 * layout, flow and pagination, and pinning pixel positions would only lock in
 * whatever the current version happens to do.
 */
import { createElement } from "react";
import { PDFDocument } from "pdf-lib";

import { buildInterviewReportPdf } from "../lib/report/pdf";
import { Paragraph, Section } from "../lib/report/pdf/primitives";
import { loadPdfjs } from "../lib/pdfjs-node";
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
const rawMoments = {
  clock: { vocalShiftS: 7, visualShiftS: 11, vocalBasis: "aligned", visualBasis: "opening-line" },
  excerpts: { 0: MOMENTS_CANARY },
};
const RAW_MOMENTS_JSON = JSON.stringify(rawMoments);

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
  // The structured report is authoritative, so neither raw markdown nor raw
  // Moments data may leak into the static export.
  reportMarkdown: RAW_MOMENTS_JSON,
  moments: rawMoments,
  startedAt: "2026-12-01T12:00:00.000Z",
  completedAt: "2026-12-01T12:20:00.000Z",
  elapsedSeconds: 1200,
} as unknown as ReportDTO;

/** A legacy pre-structured-report row: markdown body, no metrics, no scores. */
const legacyReport = {
  id: "pdf-regression-legacy",
  typeSlug: "general",
  title: null,
  status: "READY",
  turnCount: 0,
  scores: null,
  metrics: { cameraMode: null, visual: null, vocal: null, visualUnscored: null, vocalUnscored: null },
  input: { kind: "interview", interviewerName: null, industry: null, roleTitle: null },
  reportStructured: null,
  reportMarkdown: "# Evaluator notes\n\nThe session went well overall.\n\n- Clarity: *strong* throughout\n",
  checkIn: {},
  startedAt: "2026-12-01T12:00:00.000Z",
  completedAt: null,
  elapsedSeconds: null,
} as unknown as ReportDTO;

/** Every page's selectable text, as a PDF reader would extract it. */
async function extractText(bytes: Uint8Array): Promise<{ pages: string[]; all: string }> {
  const pdfjs = await loadPdfjs();
  // Copy: pdfjs may transfer/detach the backing ArrayBuffer.
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(
      content.items
        .map((item) => (item && typeof item === "object" && "str" in item ? ((item as { str?: string }).str ?? "") : ""))
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  await doc.destroy();
  return { pages, all: pages.join("\n") };
}

async function main() {
  console.log("1. Shared score-state semantics");
  check("speech-too-short suppresses an otherwise stale vocal score", resolveCardState("ON", "SPEECH_TOO_SHORT", 4) === "speech_too_short");
  check("legacy metrics preserve the not-yet-measured state", resolveCardState(null, null, null) === "not_yet_measured");

  console.log("\n2. PDF generation");
  const bytes = await buildInterviewReportPdf(report);
  check("returns a PDF header", new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-");
  const parsed = await PDFDocument.load(bytes);
  check("creates a readable PDF", parsed.getPageCount() >= 1);
  check("renders executive, delivery, and context sections across pages", parsed.getPageCount() >= 3);

  console.log("\n3. Selectable text, not a rasterized image");
  const { pages, all } = await extractText(bytes);
  // A scanned/rasterized export extracts nothing. These assert the student
  // can select and search the report, and that a screen reader can read it.
  check("extracts selectable text from every page", pages.every((page) => page.trim().length > 0));
  check("cover title is real text", all.includes("Post-interview performance report"));
  check("embeds fonts rather than relying on reader substitution", /\/FontFile[23]?\b/.test(Buffer.from(bytes).toString("latin1")));

  console.log("\n4. Multilingual scripts survive the round trip");
  // Each of these only extracts if the right Noto face supplied the glyphs:
  // Latin and CJK share one sentence, so this also proves per-code-point
  // font substitution inside a single run.
  check("renders Japanese", all.includes("候補者は構造化された回答を提供しました"));
  check("renders Devanagari", /सॉफ्टवेयर/.test(all) || /इंजी/.test(all));
  check("renders Latin beside CJK in one paragraph", all.includes("They should continue connecting each example"));

  console.log("\n5. Shared sections present, Moments omitted");
  for (const section of [
    "Performance at a glance",
    "Practice next",
    "Executive overview",
    "Report details",
    "What worked well",
    "Opportunities to improve",
    "Statistics",
    "Delivery",
    "Content and category notes",
    "Rubric context",
    "Check-in disclosure",
  ]) {
    check(`renders the ${section} section`, all.includes(section));
  }
  // Moments is a transcript/timeline surface the static export deliberately
  // does not reproduce. See the note atop lib/report/pdf/sections.tsx.
  check("omits the Moments section", !/\bMoments\b/.test(all));
  check("excludes the injected Moments canary", !all.includes(MOMENTS_CANARY));
  check("excludes the injected raw Moments JSON", !all.includes(RAW_MOMENTS_JSON));
  check("does not reproduce student speech verbatim", !all.includes("I'm ready to begin the interview"));

  console.log("\n6. Automatic flow, pagination and footer");
  check("repeats the footer label on every page", pages.every((page) => page.includes("Leadership Avatar")));
  // The page number comes from react-pdf's render callback after pagination;
  // a wrong total here means the second totals round did not run.
  check(
    "numbers every page against the real total",
    pages.every((page, index) => page.includes(`${index + 1} / ${pages.length}`)),
  );
  // The banner grows to fit; it never ellipsizes. react-pdf hyphenates at the
  // line breaks it chooses, so compare with soft hyphenation undone rather
  // than pinning whatever break the current version picks.
  const dehyphenated = all.replace(/-\s+/g, "");
  check("flows a long cover title without truncating it", dehyphenated.includes("colliding with the overview section"));
  check("never ellipsizes report prose", !/…|\.\.\./.test(all));

  console.log("\n7. Suppression agrees with the report page");
  // The fixture answers the phone check-in with "Something else", so the
  // affirmed-only disclosure must not repeat the observation, and the hidden
  // band row must be gone from Delivery.
  check("hides a reclassified observation", !all.includes("Phone visible"));
  check("states that check-in answers never change scores", all.includes("never change scores"));

  console.log("\n8. Legacy rows still export");
  const legacyBytes = await buildInterviewReportPdf(legacyReport);
  const legacy = await extractText(legacyBytes);
  check("renders a pre-structured-report row", legacy.pages.length >= 1);
  check("renders the legacy markdown body", legacy.all.includes("The session went well overall"));
  check("strips markdown emphasis markers", !legacy.all.includes("*strong*") && legacy.all.includes("strong"));
  check("omits sections it has no data for", !legacy.all.includes("Rubric context"));

  console.log("\n9. Extension seam");
  // Specialty and mode panels are NOT implemented here; this only proves the
  // seam a later worktree fills reaches the document, in order, after the
  // shared sections.
  const withExtra = await buildInterviewReportPdf(report, {
    extraSections: ({ report: passed, view }) =>
      passed.id === report.id && view.cameraRows.length > 0
        ? createElement(Section, {
            key: "probe",
            title: "Seam probe",
            children: createElement(Paragraph, { children: "Seam reached." }),
          })
        : null,
  });
  const extra = await extractText(withExtra);
  check("renders sections supplied through the seam", extra.all.includes("Seam probe"));
  check("passes the report and resolved delivery view to the builder", extra.all.includes("Seam reached."));
  check("keeps seam sections after the shared ones", extra.all.indexOf("Seam probe") > extra.all.indexOf("Check-in disclosure"));

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
