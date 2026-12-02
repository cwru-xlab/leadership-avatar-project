import { readFile } from "node:fs/promises";
import path from "node:path";

import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import { listRubricDimensionsForSlug } from "@/lib/engine/resolve";
import {
  visualBands,
  visualBodyLanguageBands,
  visualObservationCaveat,
  visualObservationRows,
  vocalBands,
  formatTimecode,
  type MetricBandRow,
} from "@/lib/metrics/bands";
import type { ReportDTO } from "@/lib/report/dto";
import { applyCheckInHiding, checkInCoaching, CHECK_IN_ANSWER_LABELS, CHECK_IN_FLAG_IDS, CHECK_IN_FLAGS, type CheckInAnswers } from "@/lib/report/check-in";
import { reclockVisual, fallbackClock } from "@/lib/report/moments";
import { interviewPdfModePanels } from "@/lib/report/pdf-mode-panels";
import { rubricItemKey, rubricItemLabel } from "@/lib/report/rubric-labels";
import {
  resolveCardState,
  SCORE_LABELS,
  scoreLevel,
  UNSCORED_COPY,
} from "@/lib/report/score-card-state";
import { displayReportTitle, formatReportWhen, typeLabelForReport } from "@/lib/report/title";

const PAGE = { width: 612, height: 792, margin: 42, bottom: 52 };
const INK = rgb(9 / 255, 20 / 255, 58 / 255);
const BLUE = rgb(0, 48 / 255, 113 / 255);
const TRUE_BLUE = rgb(0, 122 / 255, 184 / 255);
const ORANGE = rgb(1, 146 / 255, 57 / 255);
// Leadership Avatar token roles: Dark Blue at 68%/14% on white, and Light Blue as a tint.
const MUTED = rgb(88 / 255, 94 / 255, 121 / 255);
const LINE = rgb(220 / 255, 222 / 255, 225 / 255);
const PALE_BLUE = rgb(237 / 255, 246 / 255, 250 / 255);
const GREEN = rgb(55 / 255, 126 / 255, 114 / 255);
const WHITE = rgb(1, 1, 1);

const FONT_DIRECTORY = path.join(process.cwd(), "assets", "pdf-fonts");

type Fonts = {
  regular: PDFFont;
  bold: PDFFont;
  display: PDFFont;
  mono: PDFFont;
  devanagari: PDFFont;
  devanagariBold: PDFFont;
  japanese: PDFFont;
  korean: PDFFont;
  chinese: PDFFont;
};

type Writer = {
  page: PDFPage;
  y: number;
  fonts: Fonts;
  pageNumber: number;
  addPage: () => void;
};

type TextOptions = { size?: number; color?: ReturnType<typeof rgb>; indent?: number; font?: PDFFont };

function clean(text: string | null | undefined) {
  return (text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .trim();
}

function fontFor(text: string, fonts: Fonts, preferred?: PDFFont) {
  if (preferred) return preferred;
  if (/[ऀ-ॿ]/.test(text)) return fonts.devanagari;
  if (/[぀-ヿ]/.test(text)) return fonts.japanese;
  if (/[가-힯]/.test(text)) return fonts.korean;
  if (/[㐀-鿿豈-﫿]/.test(text)) return fonts.chinese;
  return fonts.regular;
}

function boldFontFor(text: string, fonts: Fonts) {
  if (/[ऀ-ॿ]/.test(text)) return fonts.devanagariBold;
  // The Noto CJK families are embedded in their regular face to keep source
  // assets and exported files manageable. They include Latin fallback glyphs.
  if (/[぀-ヿ]/.test(text)) return fonts.japanese;
  if (/[가-힯]/.test(text)) return fonts.korean;
  if (/[㐀-鿿豈-﫿]/.test(text)) return fonts.chinese;
  return fonts.bold;
}

function displayFontFor(text: string, fonts: Fonts) {
  // Newsreader is the product's Latin display face. Use the existing script-safe
  // fallbacks whenever a title needs glyph coverage beyond its Latin subset.
  return /[ऀ-ॿ぀-ヿ가-힯㐀-鿿豈-﫿]/.test(text) ? boldFontFor(text, fonts) : fonts.display;
}

function hardBreak(token: string, font: PDFFont, size: number, width: number) {
  const pieces: string[] = [];
  let piece = "";
  for (const character of Array.from(token)) {
    const proposal = piece + character;
    if (piece && font.widthOfTextAtSize(proposal, size) > width) {
      pieces.push(piece);
      piece = character;
    } else {
      piece = proposal;
    }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function lines(text: string, font: PDFFont, size: number, width: number) {
  const words = clean(text).replace(/\s+/g, " ").split(" ").filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (const word of words) {
    const tokens = font.widthOfTextAtSize(word, size) > width ? hardBreak(word, font, size, width) : [word];
    for (const token of tokens) {
      const proposed = line ? `${line} ${token}` : token;
      if (font.widthOfTextAtSize(proposed, size) <= width) {
        line = proposed;
      } else {
        if (line) out.push(line);
        line = token;
      }
    }
  }
  if (line) out.push(line);
  return out;
}

function footer(writer: Writer) {
  writer.page.drawLine({ start: { x: PAGE.margin, y: 31 }, end: { x: PAGE.width - PAGE.margin, y: 31 }, thickness: 0.6, color: LINE });
  writer.page.drawText("Leadership Avatar · Interview report", { x: PAGE.margin, y: 18, size: 9, font: writer.fonts.regular, color: MUTED });
  writer.page.drawText(String(writer.pageNumber), { x: PAGE.width - PAGE.margin - 5, y: 18, size: 9, font: writer.fonts.bold, color: MUTED });
}

function ensure(writer: Writer, height: number) {
  if (writer.y - height >= PAGE.bottom) return;
  footer(writer);
  writer.addPage();
}

function heading(writer: Writer, text: string) {
  // Keep a section title with at least one following line of content.
  ensure(writer, 52);
  const font = displayFontFor(text, writer.fonts);
  writer.page.drawText(text, { x: PAGE.margin, y: writer.y, size: 16, font, color: BLUE });
  writer.page.drawRectangle({ x: PAGE.margin, y: writer.y - 8, width: 28, height: 2.5, color: ORANGE });
  writer.y -= 26;
}

function paragraph(writer: Writer, text: string, options: TextOptions = {}) {
  const size = options.size ?? 10.5;
  const x = PAGE.margin + (options.indent ?? 0);
  const available = PAGE.width - PAGE.margin - x;
  const font = fontFor(text, writer.fonts, options.font);
  for (const line of lines(text, font, size, available)) {
    ensure(writer, size + 4);
    writer.page.drawText(line, { x, y: writer.y, size, font, color: options.color ?? INK });
    writer.y -= size + 4;
  }
  writer.y -= 5;
}

function labeled(writer: Writer, label: string, value: string) {
  const valueX = PAGE.margin + 136;
  const valueWidth = PAGE.width - PAGE.margin - valueX;
  const valueFont = fontFor(value, writer.fonts);
  const valueLines = lines(value, valueFont, 9, valueWidth);
  ensure(writer, Math.max(16, valueLines.length * 13));
  writer.page.drawText(label, { x: PAGE.margin, y: writer.y, size: 9, font: writer.fonts.bold, color: MUTED });
  valueLines.forEach((line, index) => writer.page.drawText(line, { x: valueX, y: writer.y - index * 13, size: 9, font: valueFont, color: INK }));
  writer.y -= Math.max(16, valueLines.length * 13);
}

function bullet(writer: Writer, title: string, detail: string, tail?: string | null) {
  const titleFont = boldFontFor(title, writer.fonts);
  const titleLines = lines(title, titleFont, 10.5, PAGE.width - PAGE.margin * 2 - 14);
  ensure(writer, Math.max(34, titleLines.length * 14 + 12));
  writer.page.drawCircle({ x: PAGE.margin + 4, y: writer.y - 3, size: 2.5, color: TRUE_BLUE });
  titleLines.forEach((line, index) => writer.page.drawText(line, { x: PAGE.margin + 14, y: writer.y - 7 - index * 14, size: 10.5, font: titleFont, color: INK }));
  writer.y -= titleLines.length * 14 + 7;
  paragraph(writer, detail, { indent: 14 });
  if (tail) paragraph(writer, tail, { size: 9.5, color: MUTED, indent: 14 });
  writer.y -= 4;
}

function sourceLabel(source: "resume" | "conversation" | "both" | null | undefined) {
  if (source === "resume") return "Source: resume";
  if (source === "conversation") return "Source: conversation";
  if (source === "both") return "Source: resume + conversation";
  return null;
}

function metricRows(writer: Writer, rows: MetricBandRow[], descriptive = false) {
  for (const row of rows) {
    // `labeled` reserves a narrow, unwrapped label column. Put the variable
    // status phrase in its wrapping value column so poor-performance reports
    // cannot collide with their own metric values.
    labeled(writer, row.label, `${row.value}${row.offTarget ? " · Worth attention" : ""}`);
  }
  if (descriptive) writer.y -= 2;
}

function subheading(writer: Writer, text: string) {
  // Keep the group name with its first metric row instead of orphaning it at a page foot.
  ensure(writer, 35);
  writer.page.drawText(text, { x: PAGE.margin, y: writer.y, size: 11, font: writer.fonts.bold, color: BLUE });
  writer.y -= 17;
}

function scoreCards(writer: Writer, report: ReportDTO) {
  const cards = [
    ["Visual & environment", "visual"],
    ["Vocal delivery", "vocal"],
    ["Content & structure", "content"],
    ["Behavioral & mindset", "behavioral"],
  ] as const;
  const gap = 10;
  const cardWidth = (PAGE.width - PAGE.margin * 2 - gap) / 2;
  const cardHeight = 66;
  ensure(writer, cardHeight * 2 + gap + 8);
  cards.forEach(([label, key], index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = PAGE.margin + column * (cardWidth + gap);
    const y = writer.y - row * (cardHeight + gap);
    const score = report.scores?.[key] ?? null;
    const isDelivery = key === "visual" || key === "vocal";
    const state = isDelivery
      ? resolveCardState(report.metrics.cameraMode, key === "visual" ? report.metrics.visualUnscored : report.metrics.vocalUnscored, score)
      : score == null ? "not_scored" : "scored";
    writer.page.drawRectangle({ x, y: y - cardHeight + 6, width: cardWidth, height: cardHeight, color: WHITE, borderColor: LINE, borderWidth: 0.8 });
    writer.page.drawText(label, { x: x + 10, y: y - 10, size: 8.5, font: writer.fonts.bold, color: MUTED });
    if (state === "scored") {
      // `resolveCardState` only returns this state for a numeric score.
      if (typeof score !== "number") return;
      const level = scoreLevel(score);
      writer.page.drawText(String(level), { x: x + 10, y: y - 45, size: 28, font: writer.fonts.display, color: BLUE });
      writer.page.drawText("/ 5", { x: x + 29, y: y - 41, size: 9, font: writer.fonts.regular, color: MUTED });
      writer.page.drawText(SCORE_LABELS[level], { x: x + 58, y: y - 40, size: 9, font: writer.fonts.bold, color: level >= 4 ? GREEN : BLUE });
      return;
    }
    const copy = UNSCORED_COPY[state];
    writer.page.drawText(copy.headline, { x: x + 10, y: y - 34, size: 11, font: writer.fonts.bold, color: MUTED });
    const copyLines = lines(copy.subLine, writer.fonts.regular, 7.5, cardWidth - 20);
    copyLines.slice(0, 2).forEach((line, lineIndex) => writer.page.drawText(line, { x: x + 10, y: y - 46 - lineIndex * 9, size: 7.5, font: writer.fonts.regular, color: MUTED }));
  });
  writer.y -= cardHeight * 2 + gap + 10;
}

function statCards(writer: Writer, report: ReportDTO) {
  const vocal = report.metrics.vocal && report.metrics.vocalUnscored !== "TYPED_ONLY" && report.metrics.vocal.coverage.spoken_seconds > 0 ? report.metrics.vocal : null;
  const visual = report.metrics.visual && report.metrics.visualUnscored !== "CAMERA_OFF_OPTOUT" ? report.metrics.visual : null;
  const stats: Array<{ label: string; value: string; unit: string; note: string }> = [];
  if (vocal) {
    const minutes = Math.max(vocal.coverage.spoken_seconds / 60, 1 / 60);
    const bands = Object.fromEntries(vocalBands(vocal).map((row) => [row.label, row.value]));
    const rate = Math.round(vocal.words_per_minute);
    const paceNote = rate < 100 ? "Below interview target: 100–159 wpm" : rate > 159 ? "Above interview target: 100–159 wpm" : "In interview target: 100–159 wpm";
    stats.push({ label: "Speech rate", value: String(rate), unit: "wpm", note: `${bands.Pace} · ${paceNote}` });
    stats.push({ label: "Filler words", value: String(vocal.filler_word_count), unit: "total", note: `${bands["Filler words"]} · ${(vocal.filler_word_count / minutes).toFixed(1)} per spoken minute` });
    stats.push({ label: "Pauses", value: String(vocal.pause_count), unit: "total", note: `${bands.Pauses} · ${(vocal.pause_count / minutes).toFixed(1)} per spoken minute` });
    stats.push({ label: "Volume consistency", value: String(Math.round(vocal.volume_consistency * 100)), unit: "%", note: bands.Volume });
    stats.push({ label: "Speaking time", value: formatTimecode(vocal.coverage.spoken_seconds), unit: "spoken", note: `Across ${vocal.coverage.spoken_turns} answer${vocal.coverage.spoken_turns === 1 ? "" : "s"}` });
  }
  if (visual) {
    const bands = Object.fromEntries(visualBands(visual).map((row) => [row.label, row.value]));
    if (typeof visual.face_presence_pct === "number") stats.push({ label: "On camera", value: String(Math.round(visual.face_presence_pct)), unit: "%", note: bands["On camera"] ?? "Measured during capture" });
    stats.push({ label: "Eye contact", value: String(Math.round(visual.eye_contact_pct)), unit: "%", note: bands["Eye contact"] });
    stats.push({ label: "Framing", value: String(Math.round(visual.camera_centered_pct)), unit: "%", note: bands.Framing });
  }
  if (!stats.length) return;
  heading(writer, "Statistics");
  const gap = 8;
  const cardWidth = (PAGE.width - PAGE.margin * 2 - gap) / 2;
  const cardHeight = 60;
  for (let index = 0; index < stats.length; index += 2) {
    ensure(writer, cardHeight + gap);
    for (const [column, stat] of stats.slice(index, index + 2).entries()) {
      const x = PAGE.margin + column * (cardWidth + gap);
      const y = writer.y;
      writer.page.drawRectangle({ x, y: y - cardHeight + 5, width: cardWidth, height: cardHeight, color: WHITE, borderColor: LINE, borderWidth: 0.8 });
      writer.page.drawText(stat.label, { x: x + 10, y: y - 10, size: 8.5, font: writer.fonts.bold, color: MUTED });
      writer.page.drawText(stat.value, { x: x + 10, y: y - 34, size: 18, font: writer.fonts.display, color: BLUE });
      writer.page.drawText(stat.unit, { x: x + 14 + writer.fonts.display.widthOfTextAtSize(stat.value, 18), y: y - 30, size: 8, font: writer.fonts.regular, color: MUTED });
      const note = lines(stat.note, writer.fonts.regular, 7.2, cardWidth - 20)[0];
      if (note) writer.page.drawText(note, { x: x + 10, y: y - 47, size: 7.2, font: writer.fonts.regular, color: MUTED });
    }
    writer.y -= cardHeight + gap;
  }
}

function checkInDisclosure(writer: Writer, answers: CheckInAnswers | undefined, visual: ReportDTO["metrics"]["visual"]) {
  const answered = CHECK_IN_FLAG_IDS.filter((flag) => answers?.[flag]);
  if (!answered.length) return;
  heading(writer, "Check-in disclosure");
  paragraph(writer, "Student check-in responses never change scores. Observations marked No or Something else are removed from this report.", { size: 9.5, color: MUTED });
  // Only an affirmed observation is appropriate to repeat in an export. A
  // denied or reclassified detector result stays hidden, as it does in Delivery.
  for (const flag of answered.filter((id) => answers?.[id]?.answer === "yes")) {
    const entry = answers?.[flag];
    if (!entry) continue;
    const when = visual ? CHECK_IN_FLAGS[flag].when(visual) ?? "during the session" : "during the session";
    paragraph(writer, CHECK_IN_FLAGS[flag].question(when), { size: 9.5, color: MUTED });
    labeled(writer, "Student response", CHECK_IN_ANSWER_LABELS[entry.answer]);
  }
  for (const coaching of checkInCoaching(answers ?? {})) paragraph(writer, coaching, { size: 9.5 });
}

function practiceNext(writer: Writer, text: string) {
  const font = displayFontFor(text, writer.fonts);
  const width = PAGE.width - PAGE.margin * 2 - 30;
  const wrapped = lines(text, font, 10.5, width);
  const height = Math.max(52, 33 + wrapped.length * 13);
  if (height <= PAGE.height - PAGE.bottom - PAGE.margin) {
    ensure(writer, height + 16);
    writer.page.drawRectangle({ x: PAGE.margin, y: writer.y - height + 4, width: PAGE.width - PAGE.margin * 2, height, color: PALE_BLUE });
    writer.page.drawRectangle({ x: PAGE.margin, y: writer.y - height + 4, width: 4, height, color: ORANGE });
    writer.page.drawText("Practice next", { x: PAGE.margin + 16, y: writer.y - 14, size: 9, font: writer.fonts.bold, color: BLUE });
    wrapped.forEach((line, index) => writer.page.drawText(line, { x: PAGE.margin + 16, y: writer.y - 30 - index * 13, size: 10.5, font, color: INK }));
    writer.y -= height + 16;
    return;
  }
  heading(writer, "Practice next");
  paragraph(writer, text, { font, size: 10.5 });
}

function markdown(writer: Writer, source: string) {
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) { writer.y -= 5; continue; }
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) { heading(writer, headingMatch[2].replace(/[*_`]/g, "")); continue; }
    const bulletMatch = /^[-*+]\s+(.+)$/.exec(line);
    if (bulletMatch) { bullet(writer, bulletMatch[1].replace(/[*_`]/g, ""), ""); continue; }
    paragraph(writer, line.replace(/[*_`]/g, ""));
  }
}

async function embedFonts(doc: PDFDocument, report: ReportDTO): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const load = (name: string) => readFile(path.join(FONT_DIRECTORY, name));
  const loadProductFont = (name: string) => readFile(path.join(process.cwd(), "styles", "fonts", name));
  const source = JSON.stringify(report);
  const [regularBytes, boldBytes, displayBytes, monoBytes, devanagariBytes, devanagariBoldBytes] = await Promise.all([
    loadProductFont("public-sans-latin.woff2"),
    load("NotoSans-Bold.ttf"),
    loadProductFont("newsreader-latin.woff2"),
    loadProductFont("ibm-plex-mono-400-latin.woff2"),
    load("NotoSansDevanagari-Regular.ttf"),
    load("NotoSansDevanagari-Bold.ttf"),
  ]);
  // fontkit cannot reliably subset the product's WOFF2 variable fonts; embed
  // their compact Latin files whole rather than risking an export-time failure.
  const regular = await doc.embedFont(regularBytes, { subset: false });
  const [bold, display, mono, devanagari, devanagariBold] = await Promise.all([
    doc.embedFont(boldBytes, { subset: true }),
    doc.embedFont(displayBytes, { subset: false }),
    doc.embedFont(monoBytes, { subset: false }),
    doc.embedFont(devanagariBytes, { subset: true }),
    doc.embedFont(devanagariBoldBytes, { subset: true }),
  ]);
  // pdf-lib/fontkit cannot subset these CFF-based CJK fonts reliably. Load a
  // complete CJK face only when that script is actually present; Latin reports
  // remain compact while CJK reports remain accurate rather than failing.
  const cjk = async (matches: RegExp, filename: string) =>
    matches.test(source) ? doc.embedFont(await load(filename), { subset: false }) : regular;
  return {
    regular,
    bold,
    display,
    mono,
    devanagari,
    devanagariBold,
    japanese: await cjk(/[぀-ヿ]/, "NotoSansCJKjp-Regular.otf"),
    korean: await cjk(/[가-힯]/, "NotoSansCJKkr-Regular.otf"),
    chinese: await cjk(/[㐀-鿿豈-﫿]/, "NotoSansCJKsc-Regular.otf"),
  };
}

function executiveSummary(summary: string) {
  const sentences = summary.match(/[^.!?。！？]+[.!?。！？]+(?:\s|$)?/g) ?? [summary];
  return sentences.slice(0, 2).join("").trim() || summary;
}

/** A static, accessible PDF treatment of a completed post-interview report. */
export async function buildInterviewReportPdf(report: ReportDTO) {
  const doc = await PDFDocument.create();
  doc.setTitle("Leadership Avatar interview report");
  doc.setSubject("Post-interview performance report");
  doc.setAuthor("Leadership Avatar");
  const fonts = await embedFonts(doc, report);
  let writer: Writer;
  const addPage = () => {
    writer.page = doc.addPage([PAGE.width, PAGE.height]);
    writer.y = PAGE.height - PAGE.margin;
    writer.pageNumber += 1;
  };
  writer = { page: doc.addPage([PAGE.width, PAGE.height]), y: PAGE.height - PAGE.margin, fonts, pageNumber: 1, addPage };

  const rawTitle = displayReportTitle({ title: report.title, typeSlug: report.typeSlug, input: report.input });
  const titleFont = displayFontFor(rawTitle, fonts);
  const titleLines = lines(rawTitle, titleFont, 25, PAGE.width - PAGE.margin * 2);
  const coverTitle = titleLines.length > 2 ? [...titleLines.slice(0, 1), `${titleLines[1].replace(/…?$/, "")}…`] : titleLines;
  const bannerHeight = Math.max(170, 110 + coverTitle.length * 30);
  const bannerBottom = PAGE.height - bannerHeight;
  writer.page.drawRectangle({ x: 0, y: bannerBottom, width: PAGE.width, height: bannerHeight, color: BLUE });
  writer.page.drawRectangle({ x: PAGE.margin, y: PAGE.height - 34, width: 42, height: 4, color: ORANGE });
  writer.page.drawText("Post-interview performance report", { x: PAGE.margin, y: PAGE.height - 53, size: 9, font: fonts.bold, color: WHITE });
  coverTitle.forEach((line, index) => writer.page.drawText(line, { x: PAGE.margin, y: PAGE.height - 94 - index * 30, size: 25, font: titleFont, color: WHITE }));
  writer.y = bannerBottom - 36;

  const structured = report.reportStructured;
  heading(writer, "Performance at a glance");
  scoreCards(writer, report);
  if (structured?.practice_next) practiceNext(writer, structured.practice_next);

  heading(writer, "Executive overview");
  if (structured?.overall_summary) paragraph(writer, executiveSummary(structured.overall_summary), { size: 10.5 });
  else if (!report.reportMarkdown) paragraph(writer, "No written evaluator summary was available for this report.", { color: MUTED });

  heading(writer, "Report details");
  const interview = report.input?.kind === "interview" ? report.input : null;
  labeled(writer, "Interview type", typeLabelForReport(report.typeSlug));
  if (interview?.roleTitle) labeled(writer, "Target role", interview.roleTitle);
  if (interview?.industry) labeled(writer, "Industry", interview.industry);
  if (interview?.interviewerName) labeled(writer, "Interviewer", interview.interviewerName);
  labeled(writer, "Completed", report.completedAt ? formatReportWhen(report.completedAt) : "Not recorded");
  labeled(writer, "Transcript turns", String(report.turnCount));
  if (report.elapsedSeconds != null) labeled(writer, "Session length", `${Math.floor(report.elapsedSeconds / 60)}m ${report.elapsedSeconds % 60}s`);
  writer.y -= 8;

  const lede = structured?.overall_summary ? executiveSummary(structured.overall_summary) : null;
  if (structured?.overall_summary && lede !== structured.overall_summary) {
    heading(writer, "Evaluator summary");
    paragraph(writer, structured.overall_summary, { size: 11 });
  } else if (report.reportMarkdown) {
    heading(writer, "Evaluator summary");
    markdown(writer, report.reportMarkdown);
  }

  if (structured?.strengths.length) {
    heading(writer, "What worked well");
    for (const item of structured.strengths) {
      const tail = [sourceLabel(item.source), item.evidence ? `Evidence: “${item.evidence}”` : null].filter(Boolean).join(" · ");
      bullet(writer, item.title, item.detail, tail || null);
    }
  }
  if (structured?.growth_areas.length) {
    heading(writer, "Opportunities to improve");
    for (const item of structured.growth_areas) {
      const tail = [sourceLabel(item.source), item.suggestion ? `Try this: ${item.suggestion}` : null, item.timecodes.length ? `Observed at ${item.timecodes.join(", ")}.` : null].filter(Boolean).join(" · ");
      bullet(writer, item.title, item.detail, tail || null);
    }
  }

  statCards(writer, report);

  const rawVisual = report.metrics.visual && report.metrics.visualUnscored !== "CAMERA_OFF_OPTOUT"
    ? reclockVisual(report.metrics.visual, report.moments?.clock ?? fallbackClock(report.metrics.visual))
    : null;
  const checkedIn = rawVisual ? applyCheckInHiding(rawVisual, report.checkIn ?? {}) : null;
  const checkedVisual = checkedIn?.visual ?? null;
  const hiddenRows = checkedIn?.hiddenRowLabels ?? new Set<string>();
  const vocal = report.metrics.vocal && report.metrics.vocalUnscored !== "TYPED_ONLY" && report.metrics.vocal.coverage.spoken_seconds > 0 ? report.metrics.vocal : null;
  const cameraRows = checkedVisual ? visualBands(checkedVisual).filter((row) => !hiddenRows.has(row.label)) : [];
  const bodyRows = checkedVisual ? visualBodyLanguageBands(checkedVisual).filter((row) => !hiddenRows.has(row.label)) : [];
  const observationRows = checkedVisual ? visualObservationRows(checkedVisual).filter((row) => !hiddenRows.has(row.label)) : [];
  if (cameraRows.length || vocal || bodyRows.length || observationRows.length) {
    heading(writer, "Delivery");
    if (cameraRows.length) {
      subheading(writer, "On camera");
      metricRows(writer, cameraRows);
      if (structured?.category_notes.visual) paragraph(writer, structured.category_notes.visual, { size: 9.5, color: MUTED });
    }
    if (vocal) {
      subheading(writer, "Voice");
      metricRows(writer, vocalBands(vocal));
      if (structured?.category_notes.vocal) paragraph(writer, structured.category_notes.vocal, { size: 9.5, color: MUTED });
    }
    if (bodyRows.length) {
      subheading(writer, "Body language");
      metricRows(writer, bodyRows);
    }
    if (observationRows.length && checkedVisual) {
      subheading(writer, "Observations");
      paragraph(writer, "Things the camera recorded during the session. These do not affect any score.", { size: 9.5, color: MUTED });
      metricRows(writer, observationRows, true);
      const caveat = visualObservationCaveat(checkedVisual);
      if (caveat) paragraph(writer, caveat, { size: 9, color: MUTED });
    }
  }

  const categories = structured?.category_notes;
  const deferredCategoryNotes = categories
    ? [
        ["Visual & environment", categories.visual, !cameraRows.length],
        ["Vocal delivery", categories.vocal, !vocal],
        ["Content & structure", categories.content, true],
        ["Behavioral & mindset", categories.behavioral, true],
      ].filter((entry): entry is [string, string, boolean] => Boolean(entry[1]) && Boolean(entry[2]))
    : [];
  if (deferredCategoryNotes.length) {
    heading(writer, "Content and category notes");
    for (const [label, note] of deferredCategoryNotes) {
      ensure(writer, 30);
      writer.page.drawText(label, { x: PAGE.margin, y: writer.y, size: 10, font: writer.fonts.bold, color: BLUE });
      writer.y -= 15;
      paragraph(writer, note);
    }
  }
  if (structured?.rubric_notes.length) {
    heading(writer, "Rubric context");
    const dimensions = listRubricDimensionsForSlug(report.typeSlug) ?? [];
    const labels = Object.fromEntries(dimensions.map((dimension) => [dimension.key, dimension.label]));
    for (const note of structured.rubric_notes) {
      const key = rubricItemKey(note.item, labels);
      const rawScore = key ? report.scores?.[key] ?? null : report.scores?.[note.item] ?? null;
      const scoreIsSuppressed = (key === "visual" || key === "vocal") &&
        resolveCardState(report.metrics.cameraMode, key === "visual" ? report.metrics.visualUnscored : report.metrics.vocalUnscored, rawScore) !== "scored";
      const score = scoreIsSuppressed ? null : rawScore;
      const scoreText = typeof score === "number" && Number.isInteger(score)
        ? ` · ${score}/5 ${SCORE_LABELS[score] ?? ""}`
        : "";
      bullet(writer, `${rubricItemLabel(note.item, labels)}${scoreText}`, note.note);
    }
  }

  checkInDisclosure(writer, report.checkIn, rawVisual);

  // Browser-only panels contain disclosures and controls. This registry emits
  // the interview's mode-specific data as complete, linear static sections;
  // Moments is omitted deliberately because this export is not a transcript/timeline artifact.
  for (const modePanel of interviewPdfModePanels(report)) {
    heading(writer, modePanel.title);
    for (const entry of modePanel.entries) labeled(writer, entry.label, entry.value);
  }

  footer(writer);
  return doc.save();
}
