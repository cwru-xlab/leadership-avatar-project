import { readFile } from "node:fs/promises";
import path from "node:path";

import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";

import { listRubricDimensionsForSlug } from "@/lib/engine/resolve";
import type { ReportDTO } from "@/lib/report/dto";
import {
  resolveCardState,
  SCORE_LABELS,
  scoreLevel,
  UNSCORED_COPY,
} from "@/lib/report/score-card-state";
import { displayReportTitle, formatReportWhen, typeLabelForReport } from "@/lib/report/title";

const PAGE = { width: 612, height: 792, margin: 48, bottom: 52 };
const INK = rgb(9 / 255, 20 / 255, 58 / 255);
const BLUE = rgb(0, 48 / 255, 113 / 255);
const TRUE_BLUE = rgb(0, 122 / 255, 184 / 255);
const ORANGE = rgb(1, 146 / 255, 57 / 255);
const MUTED = rgb(74 / 255, 85 / 255, 104 / 255);
const LINE = rgb(214 / 255, 221 / 255, 230 / 255);
const PALE_BLUE = rgb(237 / 255, 245 / 255, 250 / 255);
const WHITE = rgb(1, 1, 1);

const FONT_DIRECTORY = path.join(process.cwd(), "assets", "pdf-fonts");

type Fonts = {
  regular: PDFFont;
  bold: PDFFont;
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
  writer.page.drawText("Leadership Avatar · Interview report", { x: PAGE.margin, y: 18, size: 8, font: writer.fonts.regular, color: MUTED });
  writer.page.drawText(String(writer.pageNumber), { x: PAGE.width - PAGE.margin - 5, y: 18, size: 8, font: writer.fonts.bold, color: MUTED });
}

function ensure(writer: Writer, height: number) {
  if (writer.y - height >= PAGE.bottom) return;
  footer(writer);
  writer.addPage();
}

function heading(writer: Writer, text: string) {
  ensure(writer, 34);
  const font = boldFontFor(text, writer.fonts);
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
  writer.page.drawCircle({ x: PAGE.margin + 4, y: writer.y - 3, size: 2.5, color: ORANGE });
  titleLines.forEach((line, index) => writer.page.drawText(line, { x: PAGE.margin + 14, y: writer.y - 7 - index * 14, size: 10.5, font: titleFont, color: INK }));
  writer.y -= titleLines.length * 14 + 7;
  paragraph(writer, detail, { indent: 14 });
  if (tail) paragraph(writer, tail, { size: 9.5, color: MUTED, indent: 14 });
  writer.y -= 4;
}

function scoreBar(writer: Writer, label: string, key: string, report: ReportDTO) {
  const score = report.scores?.[key] ?? null;
  const isDelivery = key === "visual" || key === "vocal";
  const state = isDelivery
    ? resolveCardState(report.metrics.cameraMode, key === "visual" ? report.metrics.visualUnscored : report.metrics.vocalUnscored, score)
    : score == null ? "not_scored" : "scored";
  ensure(writer, state === "scored" ? 31 : 45);
  const x = PAGE.margin;
  const barX = x + 160;
  const labelFont = boldFontFor(label, writer.fonts);
  writer.page.drawText(label, { x, y: writer.y, size: 10, font: labelFont, color: INK });
  if (state === "scored") {
    // `resolveCardState` only returns this state for a numeric score.
    if (typeof score !== "number") return;
    const level = scoreLevel(score);
    writer.page.drawRectangle({ x: barX, y: writer.y - 2, width: 150, height: 8, color: LINE });
    writer.page.drawRectangle({ x: barX, y: writer.y - 2, width: 30 * level, height: 8, color: TRUE_BLUE });
    writer.page.drawText(`${level}/5 · ${SCORE_LABELS[level]}`, { x: barX + 160, y: writer.y - 1, size: 9, font: writer.fonts.bold, color: BLUE });
    writer.y -= 24;
    return;
  }
  const copy = UNSCORED_COPY[state];
  writer.page.drawText(copy.headline, { x: barX, y: writer.y, size: 9.5, font: writer.fonts.regular, color: MUTED });
  const detailFont = fontFor(copy.subLine, writer.fonts);
  const detail = lines(copy.subLine, detailFont, 8.5, PAGE.width - PAGE.margin - barX);
  detail.slice(0, 2).forEach((line, index) => writer.page.drawText(line, { x: barX, y: writer.y - 12 - index * 10, size: 8.5, font: detailFont, color: MUTED }));
  writer.y -= 38;
}

function practiceNext(writer: Writer, text: string) {
  const font = boldFontFor(text, writer.fonts);
  const width = PAGE.width - PAGE.margin * 2 - 30;
  const wrapped = lines(text, font, 10.5, width);
  const height = Math.max(52, 33 + wrapped.length * 13);
  if (height <= PAGE.height - PAGE.bottom - PAGE.margin) {
    ensure(writer, height + 16);
    writer.page.drawRectangle({ x: PAGE.margin, y: writer.y - height + 4, width: PAGE.width - PAGE.margin * 2, height, color: PALE_BLUE });
    writer.page.drawRectangle({ x: PAGE.margin, y: writer.y - height + 4, width: 4, height, color: ORANGE });
    writer.page.drawText("PRACTICE NEXT", { x: PAGE.margin + 16, y: writer.y - 14, size: 8.5, font: writer.fonts.bold, color: BLUE });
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
  const source = JSON.stringify(report);
  const [regularBytes, boldBytes, devanagariBytes, devanagariBoldBytes] = await Promise.all([
    load("NotoSans-Regular.ttf"),
    load("NotoSans-Bold.ttf"),
    load("NotoSansDevanagari-Regular.ttf"),
    load("NotoSansDevanagari-Bold.ttf"),
  ]);
  const regular = await doc.embedFont(regularBytes, { subset: true });
  const [bold, devanagari, devanagariBold] = await Promise.all([
    doc.embedFont(boldBytes, { subset: true }),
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
    devanagari,
    devanagariBold,
    japanese: await cjk(/[぀-ヿ]/, "NotoSansCJKjp-Regular.otf"),
    korean: await cjk(/[가-힯]/, "NotoSansCJKkr-Regular.otf"),
    chinese: await cjk(/[㐀-鿿豈-﫿]/, "NotoSansCJKsc-Regular.otf"),
  };
}

/** A static, accessible PDF treatment of the completed post-interview report. */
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
  const titleFont = boldFontFor(rawTitle, fonts);
  const titleLines = lines(rawTitle, titleFont, 25, PAGE.width - PAGE.margin * 2);
  const coverTitle = titleLines.length > 2 ? [...titleLines.slice(0, 1), `${titleLines[1].replace(/…?$/, "")}…`] : titleLines;
  const bannerHeight = Math.max(170, 110 + coverTitle.length * 30);
  const bannerBottom = PAGE.height - bannerHeight;
  writer.page.drawRectangle({ x: 0, y: bannerBottom, width: PAGE.width, height: bannerHeight, color: BLUE });
  writer.page.drawRectangle({ x: PAGE.margin, y: PAGE.height - 34, width: 42, height: 4, color: ORANGE });
  writer.page.drawText("POST-INTERVIEW PERFORMANCE REPORT", { x: PAGE.margin, y: PAGE.height - 53, size: 9, font: fonts.bold, color: WHITE });
  coverTitle.forEach((line, index) => writer.page.drawText(line, { x: PAGE.margin, y: PAGE.height - 94 - index * 30, size: 25, font: titleFont, color: WHITE }));
  writer.y = bannerBottom - 36;

  heading(writer, "Overview");
  const interview = report.input?.kind === "interview" ? report.input : null;
  labeled(writer, "Interview type", typeLabelForReport(report.typeSlug));
  if (interview?.roleTitle) labeled(writer, "Target role", interview.roleTitle);
  if (interview?.industry) labeled(writer, "Industry", interview.industry);
  if (interview?.interviewerName) labeled(writer, "Interviewer", interview.interviewerName);
  labeled(writer, "Completed", report.completedAt ? formatReportWhen(report.completedAt) : "Not recorded");
  labeled(writer, "Transcript turns", String(report.turnCount));
  if (report.elapsedSeconds != null) labeled(writer, "Session length", `${Math.floor(report.elapsedSeconds / 60)}m ${report.elapsedSeconds % 60}s`);
  writer.y -= 8;

  const structured = report.reportStructured;
  heading(writer, "Performance at a glance");
  const dimensions = listRubricDimensionsForSlug(report.typeSlug) ?? [];
  for (const dimension of dimensions) scoreBar(writer, dimension.label, dimension.key, report);
  writer.y -= 4;

  if (structured?.practice_next) practiceNext(writer, structured.practice_next);

  heading(writer, "Evaluator summary");
  if (structured?.overall_summary) paragraph(writer, structured.overall_summary, { size: 11 });
  else if (report.reportMarkdown) markdown(writer, report.reportMarkdown);
  else paragraph(writer, "No written evaluator summary was available for this report.", { color: MUTED });

  if (structured?.strengths.length) {
    heading(writer, "What worked well");
    for (const item of structured.strengths) bullet(writer, item.title, item.detail, item.evidence ? `Evidence: “${item.evidence}”` : null);
  }
  if (structured?.growth_areas.length) {
    heading(writer, "Opportunities to improve");
    for (const item of structured.growth_areas) {
      const tail = [item.suggestion ? `Try this: ${item.suggestion}` : null, item.timecodes.length ? `Observed at ${item.timecodes.join(", ")}.` : null].filter(Boolean).join(" ");
      bullet(writer, item.title, item.detail, tail || null);
    }
  }
  const categories = structured?.category_notes;
  if (categories && Object.values(categories).some(Boolean)) {
    heading(writer, "Category notes");
    for (const [label, note] of [["Visual & environment", categories.visual], ["Vocal delivery", categories.vocal], ["Content & structure", categories.content], ["Behavioral & mindset", categories.behavioral]] as const) {
      if (!note) continue;
      ensure(writer, 30);
      writer.page.drawText(label, { x: PAGE.margin, y: writer.y, size: 10, font: writer.fonts.bold, color: BLUE });
      writer.y -= 15;
      paragraph(writer, note);
    }
  }
  if (structured?.rubric_notes.length) {
    heading(writer, "Detailed rubric notes");
    for (const note of structured.rubric_notes) bullet(writer, note.item, note.note);
  }

  footer(writer);
  return doc.save();
}
