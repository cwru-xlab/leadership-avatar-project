/**
 * VOICE_DRILL brief generation, at path-generation time (23-CONTEXT.md:
 * "a scenario prompt tailored from the student's own weak moment or plan
 * theme, and one live technique reminder").
 *
 * TWO LAYERS, following the knowledge-check generation pattern
 * (lib/study-plan/checks/generate.ts):
 *
 * 1. `templateBrief` — DETERMINISTIC, no model, always available. Every
 *    drill gets one first; a model failure can never leave a drill without a
 *    brief, and the drill GET route rebuilds it lazily if a write was lost.
 * 2. `generateDrillBriefs` — ONE optional model call for all drills of a
 *    path. Generation PROPOSES, validation DISPOSES: a candidate is used only
 *    if it survives every mechanical gate below, otherwise the template
 *    stands. Never repaired, never re-prompted.
 *
 * GATES (per candidate):
 *   - The tip is NEVER free text: the model picks a `technique_id` from the
 *     competency's closed TECHNIQUE_LIBRARY entries and the stored tip is
 *     that entry's reminder verbatim (coached/tips.ts Mechanism A: "name the
 *     skill, never script the words", safe by construction).
 *   - The scenario prompt passes `validateCoachSpeech` (no script cues, no
 *     quoted words that are not the student's own, length cap) — the same
 *     mechanical rules coach utterances obey.
 *   - A quote of the student is checked with `validateVerbatimQuote` against
 *     the stored transcript, must come from a moment supplied for THAT
 *     competency, and must appear verbatim inside the prompt (REQ-110).
 *   - Transcript text reaches the model ONLY through
 *     `prepareMomentsForGeneration` (REQ-109 redaction boundary).
 */
import { COMPETENCIES, type CompetencyKey } from "../../mastery/competencies";
import type { InterviewTranscript } from "../../interview/transcript";
import type { SessionMoment } from "../moments";
import { prepareMomentsForGeneration, redact } from "../moment-boundary";
import { validateVerbatimQuote } from "../verbatim";
import { techniquesForCompetency, validateCoachSpeech, type Technique } from "../coached/tips";
import { isWrittenTechnique } from "../checks/explain";
import { DRILL_DURATION, type PromptBasis, type VoiceDrillBrief } from "./types";

/** One generic situation per competency — the LAST-RESORT template, used
 * only when no moment, no source session and no theme can tailor the prompt.
 * Addressed to the student as you. Hand-written; no scripted words. */
export const SCENARIO_TEMPLATES: Readonly<Record<CompetencyKey, string>> = {
  delivery_presence:
    "Introduce yourself and the piece of work you are proudest of, as if you were opening an interview.",
  structure_and_clarity:
    "Explain a decision you made recently: what you decided, why, and what happened as a result.",
  concision_and_focus:
    "Summarise a project you worked on so that someone outside your field understands its point.",
  audience_attunement:
    "A colleague tells you they are frustrated that a shared deadline slipped. Respond to them.",
  holding_position_under_pressure:
    "You have proposed a plan and your manager says it costs too much. Respond, and keep your case.",
  credibility_of_the_case:
    "Make the case for one change you would make where you work or study, and support it.",
  outcome_achievement:
    "You have a few minutes with a senior person who could help your career. Use them to come away with a concrete next step.",
};

const MAX_SCENARIO_LENGTH = 600;
const MIN_SCENARIO_LENGTH = 40;

function labelFor(key: CompetencyKey): string {
  return COMPETENCIES.find((c) => c.key === key)?.label ?? key;
}

function closingInstruction(key: CompetencyKey): string {
  return `Take ${DRILL_DURATION.minSeconds}-${DRILL_DURATION.maxSeconds} seconds and say it out loud, focusing on ${labelFor(key).toLowerCase()}.`;
}

/**
 * Existing briefs were written as the learner ("I'm asked…"). On screen and
 * when the coach reads them, that sounds like the coach's interview. Address
 * the student as you. Quoted spans (their own words, an interviewer question
 * in quotation marks) are left untouched.
 */
export function sceneForStudent(scene: string): string {
  return scene
    .split(/("[^"]*")/)
    .map((part, i) => (i % 2 === 1 ? part : addressYou(part)))
    .join("");
}

function sentenceStart(src: string, offset: number): boolean {
  const before = src.slice(0, offset).trimEnd();
  return before.length === 0 || /[.!?]\s*$/.test(before);
}

function addressYou(text: string): string {
  const swap = (you: string, You: string, offset: number, src: string) =>
    sentenceStart(src, offset) ? You : you;
  const apos = "['\u2019]";
  return text
    .replace(/\bI take (\d+-\d+ seconds)\b/g, (_m, rest: string, offset: number, src: string) =>
      `${sentenceStart(src, offset) ? "Take" : "take"} ${rest}`,
    )
    .replace(/\bI answer it again now\b/g, "Answer it again now")
    .replace(/\bI answer that same kind of question again\b/g, "Answer that same kind of question again")
    .replace(/\bI picture\b/g, "Picture")
    .replace(new RegExp(`\\bI${apos}m\\b`, "g"), (_m, offset: number, src: string) =>
      swap("you're", "You're", offset, src),
    )
    .replace(new RegExp(`\\bI${apos}ve\\b`, "g"), (_m, offset: number, src: string) =>
      swap("you've", "You've", offset, src),
    )
    .replace(new RegExp(`\\bI${apos}ll\\b`, "g"), (_m, offset: number, src: string) =>
      swap("you'll", "You'll", offset, src),
    )
    .replace(new RegExp(`\\bI${apos}d\\b`, "g"), (_m, offset: number, src: string) =>
      swap("you'd", "You'd", offset, src),
    )
    .replace(/\bI am\b/g, (_m, offset: number, src: string) => swap("you are", "You are", offset, src))
    .replace(/\bI was\b/g, (_m, offset: number, src: string) => swap("you were", "You were", offset, src))
    .replace(/\bI were\b/g, (_m, offset: number, src: string) => swap("you were", "You were", offset, src))
    .replace(/\bI have\b/g, (_m, offset: number, src: string) => swap("you have", "You have", offset, src))
    .replace(/\bI had\b/g, (_m, offset: number, src: string) => swap("you had", "You had", offset, src))
    .replace(/\bI\b/g, (_m, offset: number, src: string) => swap("you", "You", offset, src))
    .replace(/\bmyself\b/gi, (m) => (m[0] === "M" ? "Yourself" : "yourself"))
    .replace(/\b[Mm]ine\b/g, (m) => (m[0] === "M" ? "Yours" : "yours"))
    .replace(/\b[Mm]y\b/g, (m) => (m[0] === "M" ? "Your" : "your"));
}

/**
 * What the plan's source sessions say about the student (D4): the practice
 * type, the role/industry they practiced for, and interviewer questions they
 * were actually asked. Questions are the INTERVIEWER's words (never the
 * student's), pass the same structural redactor as moments, and a question
 * the redactor would alter is dropped, never sent redacted.
 */
export interface DrillSessionContext {
  reportId: string;
  typeName: string;
  roleTitle: string | null;
  industry: string | null;
  questions: string[];
  /** The pinned question of a problem interview (case, analytics, ...), from
   * the report's own snapshot — readable even when the transcript is not. */
  caseQuestion?: string | null;
}

/** PROVISIONAL UNTIL CALIBRATED. */
const QUESTIONS_PER_SESSION = 5;
const QUESTION_LENGTH = { min: 20, max: 220 } as const;

/** An interviewer often asks without a question mark ("Walk me through..."). */
const SPOKEN_ASK =
  /^(?:(?:so|now|okay|ok|great|alright|and|then|next|first|please),?\s+)*(?:walk|talk|take) me through\b|^(?:(?:so|now|okay|ok|great|alright|and|then|next|first|please),?\s+)*(?:tell me|describe|explain|give me|share|show me|help me understand|summari[sz]e)\b/i;

/** PURE: the last question (or spoken ask) of an interviewer line, or null. */
export function questionFromInterviewerLine(line: string, selfNames: string[]): string | null {
  const sentences = line.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/);
  const latestFirst = [...sentences].reverse();
  const question = latestFirst.find((x) => x.endsWith("?")) ?? latestFirst.find((x) => SPOKEN_ASK.test(x));
  if (!question) return null;
  if (question.length < QUESTION_LENGTH.min || question.length > QUESTION_LENGTH.max) return null;
  if (question.split(" ").length < 6) return null;
  if (/["\u201C\u201D]/.test(question)) return null;
  const { changed } = redact(question, selfNames);
  return changed ? null : question;
}

/** PURE: one context per source session, questions from its transcript. */
export function buildDrillSessionContexts(
  reports: ReadonlyArray<{
    id: string;
    typeName: string;
    roleTitle: string | null;
    industry: string | null;
    caseQuestion?: string | null;
  }>,
  transcriptsByReportId: ReadonlyMap<string, InterviewTranscript>,
  selfNames: string[],
): DrillSessionContext[] {
  return reports.map((report) => {
    const turns = transcriptsByReportId.get(report.id)?.turns ?? [];
    const questions: string[] = [];
    for (const turn of turns) {
      if (turn.role !== "assistant") continue;
      const q = questionFromInterviewerLine(turn.content, selfNames);
      if (q && !questions.includes(q)) questions.push(q);
      if (questions.length >= QUESTIONS_PER_SESSION) break;
    }
    return {
      reportId: report.id,
      typeName: report.typeName,
      roleTitle: report.roleTitle?.trim() || null,
      industry: report.industry?.trim() || null,
      questions,
      caseQuestion: report.caseQuestion?.trim() || null,
    };
  });
}

export function sessionPractice(ctx: Pick<DrillSessionContext, "typeName" | "roleTitle" | "industry">): string {
  const title = ctx.roleTitle?.replace(/^an?\s+/i, "").replace(/\s+role$/i, "");
  const role = title ? ` for ${/^[aeiou]/i.test(title) ? "an" : "a"} ${title} role` : "";
  const industry = ctx.industry && !/cross-industry/i.test(ctx.industry) ? ` in ${ctx.industry}` : "";
  return `your ${ctx.typeName.toLowerCase()} practice${role}${industry}`;
}

/** A real question, and what to say around it. The one shape every
 * question-based scenario is written in and parsed back from. */
export interface QuestionScenario {
  question: string;
  /** The case a follow-up question belongs to; it makes no sense without it. */
  caseQuestion: string | null;
  /** The growth area the earlier answer was flagged for. */
  flag: string | null;
  /** "your general interview practice for a ... role"; null for a flagged moment. */
  practice: string | null;
}

const SESSIONS_LEAD = "In one of the sessions this plan was built from, ";

/** PURE: the spoken scenario. `parseQuestionScenario` reads it back. */
export function questionScenario(q: QuestionScenario, key: CompetencyKey): string {
  const lead = q.practice ? `In ${q.practice}, ` : SESSIONS_LEAD;
  const asked = q.caseQuestion
    ? `you worked on this case: ${q.caseQuestion} You were then asked: ${q.question}`
    : q.practice
      ? `the interviewer asked: ${q.question}`
      : `you were asked: ${q.question}`;
  const flagged = q.flag ? ` Your answer was flagged for "${q.flag}".` : "";
  return `${lead}${asked}${flagged} Answer it again now. ${closingInstruction(key)}`;
}

/** PURE: the parts of a stored question scenario (first- or second-person), or null. */
export function parseQuestionScenario(stored: string): QuestionScenario | null {
  const m =
    /^In ([^]+?), (?:you worked on this case: ([^]+?) You were then asked: |(?:you were|I was) asked: |the interviewer asked: )([^]+?)(?: (?:Your|My) answer was flagged for "(.+)"\.)? (?:I answer|Answer) it again now\. /.exec(
      stored,
    );
  if (!m) return null;
  return {
    question: m[3],
    caseQuestion: m[2] ?? null,
    flag: m[4] ?? null,
    practice: /^one of the sessions this plan was built from$/.test(m[1]) ? null : m[1].replace(/^my /, "your "),
  };
}

/** PURE: the flag of a drill stored before drills had to name their question
 * ("Answer that same kind of question again"), or null. */
export function missingQuestionFlag(stored: string): string | null {
  return (
    /a moment was flagged for "(.+)"\. (?:I answer|Answer) that same kind of question again\. /.exec(stored)?.[1] ?? null
  );
}

/** PURE: the hand-written prompt for a skill, when no question can be found. */
export function standardScenario(key: CompetencyKey): string {
  return `${SCENARIO_TEMPLATES[key]} ${closingInstruction(key)}`;
}

/** PURE: what one session asked, as (question, its case) — a case interview
 * with no readable follow-up still has its pinned question. */
export function askedInSession(ctx: DrillSessionContext): Array<{ question: string; caseQuestion: string | null }> {
  const caseQuestion = ctx.caseQuestion ?? null;
  if (ctx.questions.length > 0) {
    return ctx.questions.map((question) => ({ question, caseQuestion: question === caseQuestion ? null : caseQuestion }));
  }
  return caseQuestion ? [{ question: caseQuestion, caseQuestion: null }] : [];
}

type BriefMoment = Pick<SessionMoment, "linkedGrowthAreaTitles"> &
  Partial<Pick<SessionMoment, "precedingAvatarText" | "reportId">>;

/** PURE: the question a moment was answering — the interviewer's own line,
 * else the pinned question of its case — or null. */
export function questionForMoment(
  moment: BriefMoment,
  sessions: ReadonlyArray<DrillSessionContext>,
  selfNames: string[],
): { question: string; caseQuestion: string | null } | null {
  const caseQuestion = sessions.find((s) => s.reportId === moment.reportId)?.caseQuestion ?? null;
  const asked = moment.precedingAvatarText ? questionFromInterviewerLine(moment.precedingAvatarText, selfNames) : null;
  if (asked) return { question: asked, caseQuestion };
  return caseQuestion ? { question: caseQuestion, caseQuestion: null } : null;
}

/**
 * PURE: the real question an AI-written prompt paraphrases — the one sharing
 * the most content words with it (at least three, and no tie) — or null.
 */
export function questionParaphrasedBy(
  scenario: string,
  sessions: ReadonlyArray<DrillSessionContext>,
): { ctx: DrillSessionContext; question: string; caseQuestion: string | null } | null {
  const words = contentWords(scenario);
  const ranked = sessions
    .flatMap((ctx) => askedInSession(ctx).map((asked) => ({ ctx, ...asked })))
    .map((asked) => ({ asked, shared: [...contentWords(asked.question)].filter((w) => words.has(w)).length }))
    .sort((a, b) => b.shared - a.shared);
  const best = ranked[0];
  if (!best || best.shared < 3) return null;
  const tied = ranked.some((r) => r !== best && r.shared === best.shared && r.asked.question !== best.asked.question);
  return tied ? null : best.asked;
}

export interface DrillRequest {
  /** Path position — the key the route uses to attach briefs to steps. */
  position: number;
  competencyKey: CompetencyKey;
  /** 0 for the first drill on this competency, 1 for the second. */
  variant: number;
  /** The plan theme that matched this competency, verbatim, if any. */
  theme: string | null;
}

/**
 * DETERMINISTIC brief. `moments` are the competency's source moments
 * (momentsByCompetency); only a moment's growth-area TITLE (the evaluator's
 * words) and the INTERVIEWER's question are used, never the student's words.
 */
export function templateBrief(
  request: DrillRequest,
  moments: ReadonlyArray<BriefMoment>,
  opts: { sessions?: ReadonlyArray<DrillSessionContext>; selfNames?: string[] } = {},
): VoiceDrillBrief {

  const titled = moments.filter((m) => m.linkedGrowthAreaTitles.length > 0);
  const sessions = opts.sessions ?? [];
  const selfNames = opts.selfNames ?? [];

  // The first weak moment (rotated by variant) whose question is known. A
  // moment with no readable question is skipped: a drill never asks the
  // student to answer a question it cannot show.
  let found: { moment: BriefMoment; question: string; caseQuestion: string | null } | null = null;
  for (let i = 0; i < titled.length && !found; i += 1) {
    const candidate = titled[(request.variant + i) % titled.length];
    const asked = questionForMoment(candidate, sessions, selfNames);
    if (asked) found = { moment: candidate, ...asked };
  }
  const moment = found?.moment ?? null;

  // A real question from the source sessions, varied by path position.
  const asked = sessions.flatMap((ctx) => askedInSession(ctx).map((q) => ({ ctx, ...q })));
  const pick = asked.length ? asked[(request.position + request.variant) % asked.length] : null;
  const sessionCtx = sessions[0] ?? null;

  let promptBasis: PromptBasis;
  let scenarioPrompt: string;
  let sourceReportId: string | null = null;
  if (found) {
    promptBasis = "MOMENT";
    sourceReportId = found.moment.reportId ?? null;
    scenarioPrompt = questionScenario(
      {
        question: found.question,
        caseQuestion: found.caseQuestion,
        flag: found.moment.linkedGrowthAreaTitles[0],
        practice: null,
      },
      request.competencyKey,
    );
  } else if (pick) {
    promptBasis = "SESSION";
    sourceReportId = pick.ctx.reportId;
    scenarioPrompt = questionScenario(
      { question: pick.question, caseQuestion: pick.caseQuestion, flag: null, practice: sessionPractice(pick.ctx) },
      request.competencyKey,
    );
  } else if (sessionCtx && (sessionCtx.roleTitle || sessionCtx.industry)) {
    promptBasis = "SESSION";
    scenarioPrompt = `Picture ${sessionPractice(sessionCtx)}. ${standardScenario(request.competencyKey)}`;
  } else if (request.theme) {
    promptBasis = "THEME";
    scenarioPrompt = `Your plan's priority theme is "${request.theme}". ${standardScenario(request.competencyKey)}`;
  } else {
    promptBasis = "COMPETENCY";
    scenarioPrompt = standardScenario(request.competencyKey);
  }

  // Q2: the technique that FITS this prompt (and its weak-moment flag), never
  // a library-position pick. A later drill on the same competency takes the
  // next-best fit so the two reps practice different moves.
  const ranked = rankDrillTechniques(request.competencyKey, scenarioPrompt, moment?.linkedGrowthAreaTitles ?? []);
  const technique = ranked.length ? ranked[Math.min(request.variant, ranked.length - 1)] : null;

  return {
    competencyKey: request.competencyKey,
    scenarioPrompt,
    tipText: technique ? technique.reminder : `Focus on ${labelFor(request.competencyKey).toLowerCase()} throughout.`,
    techniqueId: technique ? technique.id : null,
    promptBasis,
    sourceReportId,
    quotedTurnIndex: null,
    quotedText: null,
    generationModel: "template",
  };
}

export const DRILL_GENERATION_SYSTEM_PROMPT = `You write short spoken-practice prompts ("voice drills") for a leadership-practice student. Each drill is a 60-90 second spoken rep on ONE competency.

For each requested drill return:
- "scenario_prompt": 1-3 sentences addressing the student as you, naming the situation to speak to (for example "You're in an interview… you're asked to…"). Never write as the learner ("I'm asked", "I navigated"). It MUST be specific to this student: tailor it to their own moments when supplied (the same kind of question they found hard); otherwise ground it in one of "student_sessions" — name the role or industry they practiced for and build on a question they were actually asked, paraphrased in your own words (never in quotation marks). Only when no sessions are supplied may you fall back to the plan theme. Never give them words to say, never write a sample answer, never write lines of dialogue.
- "technique_id": exactly one id from that drill's "allowed_techniques".
- "quoted_text": null, OR a line copied CHARACTER FOR CHARACTER from one of that drill's supplied moments' studentText (when the prompt reminds them what they said). If you quote, the quote must appear verbatim inside scenario_prompt, and "source_report_id"/"quoted_turn_index" must be that moment's. Otherwise all three are null.

Omit a drill rather than approximate a quote.`;

export const DRILL_GENERATION_SCHEMA = {
  name: "voice_drill_briefs",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["drills"],
    properties: {
      drills: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "position",
            "scenario_prompt",
            "technique_id",
            "quoted_text",
            "source_report_id",
            "quoted_turn_index",
          ],
          properties: {
            position: { type: "integer" },
            scenario_prompt: { type: "string" },
            technique_id: { type: "string" },
            quoted_text: { type: ["string", "null"] },
            source_report_id: { type: ["string", "null"] },
            quoted_turn_index: { type: ["integer", "null"] },
          },
        },
      },
    },
  },
} as const;

async function defaultCallModel(payload: {
  model: string;
  system: string;
  user: string;
}): Promise<unknown> {
  const OpenAI = (await import("openai")).default;
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 25_000, maxRetries: 0 });
  const completion = await openai.chat.completions.create({
    model: payload.model,
    messages: [
      { role: "system", content: payload.system },
      { role: "user", content: payload.user },
    ],
    max_tokens: 2_000,
    response_format: { type: "json_schema", json_schema: DRILL_GENERATION_SCHEMA },
  });
  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error("Drill generator returned no content");
  return content;
}

export interface DrillDiscard {
  position: number | null;
  reason: string;
}

export interface GenerateDrillBriefsArgs {
  userId: string;
  requests: DrillRequest[];
  momentsByCompetency: ReadonlyMap<CompetencyKey, SessionMoment[]>;
  transcriptsByReportId: ReadonlyMap<string, InterviewTranscript>;
  selfNames: string[];
  /** The plan's source sessions (D4). Empty -> moments/theme/template only. */
  sessionContexts?: ReadonlyArray<DrillSessionContext>;
  /** Injected for testing; defaults to the real OpenAI call. Pass `null` to
   * skip the model entirely (template only). */
  callModel?: ((payload: { model: string; system: string; user: string }) => Promise<unknown>) | null;
}

/** Moments per drill sent to the model. PROVISIONAL UNTIL CALIBRATED. */
const MOMENTS_PER_DRILL = 3;

/**
 * Returns a brief for EVERY request (template first, model override when it
 * survives the gates) plus the discards, for diagnostics. Never throws on a
 * model failure.
 */
export async function generateDrillBriefs(
  args: GenerateDrillBriefsArgs,
): Promise<{ briefs: Map<number, VoiceDrillBrief>; discarded: DrillDiscard[]; model: string | null }> {
  const briefs = new Map<number, VoiceDrillBrief>();
  for (const request of args.requests) {
    briefs.set(
      request.position,
      templateBrief(request, args.momentsByCompetency.get(request.competencyKey) ?? [], {
        sessions: args.sessionContexts,
        selfNames: args.selfNames,
      }),
    );
  }
  const discarded: DrillDiscard[] = [];
  // User decision 2026-12-03: a drill shows the interviewer's EXACT question.
  // The model paraphrases, so it only writes drills that have no question.
  const requests = args.requests.filter((r) => !parseQuestionScenario(briefs.get(r.position)!.scenarioPrompt));
  if (requests.length === 0 || args.callModel === null) return { briefs, discarded, model: null };

  const model = process.env.DRILL_GENERATION_MODEL || process.env.CHECK_GENERATION_MODEL || "gpt-4.1";

  // REDACTION BOUNDARY: the only way transcript text reaches the model.
  const preparedByCompetency = new Map<CompetencyKey, SessionMoment[]>();
  try {
    for (const request of requests) {
      if (preparedByCompetency.has(request.competencyKey)) continue;
      const raw = args.momentsByCompetency.get(request.competencyKey) ?? [];
      const prepared = prepareMomentsForGeneration({
        requestingUserId: args.userId,
        moments: raw,
        momentOwnerUserIds: raw.map(() => args.userId),
        selfNames: args.selfNames,
      });
      preparedByCompetency.set(request.competencyKey, prepared.moments);
    }
  } catch (error) {
    discarded.push({ position: null, reason: `moment preparation failed: ${error instanceof Error ? error.message : String(error)}` });
    return { briefs, discarded, model };
  }

  const sessions = args.sessionContexts ?? [];
  const userMessage = JSON.stringify({
    student_sessions: sessions.map((ctx) => ({
      type: ctx.typeName,
      role: ctx.roleTitle,
      industry: ctx.industry,
      questions_asked: ctx.questions,
    })),
    drills: requests.map((r) => {
      const competency = COMPETENCIES.find((c) => c.key === r.competencyKey)!;
      const moments = (preparedByCompetency.get(r.competencyKey) ?? []).slice(
        r.variant * MOMENTS_PER_DRILL,
        r.variant * MOMENTS_PER_DRILL + MOMENTS_PER_DRILL,
      );
      return {
        position: r.position,
        competency: { label: competency.label, description: competency.description },
        plan_theme: r.theme,
        allowed_techniques: allowedDrillTechniques(r.competencyKey).map((t) => ({ id: t.id, name: t.name })),
        moments: moments.map((m) => ({
          reportId: m.reportId,
          turnIndex: m.turnIndex,
          studentText: m.studentText,
          precedingAvatarText: m.precedingAvatarText,
          growthAreas: m.linkedGrowthAreaTitles,
        })),
      };
    }),
  });

  let raw: unknown;
  try {
    raw = await (args.callModel ?? defaultCallModel)({ model, system: DRILL_GENERATION_SYSTEM_PROMPT, user: userMessage });
  } catch (error) {
    discarded.push({ position: null, reason: `model call failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300) });
    return { briefs, discarded, model };
  }

  let candidates: unknown[];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { drills?: unknown }).drills)) {
      throw new Error("missing drills array");
    }
    candidates = (parsed as { drills: unknown[] }).drills;
  } catch (error) {
    discarded.push({ position: null, reason: `malformed model output: ${error instanceof Error ? error.message : String(error)}` });
    return { briefs, discarded, model };
  }

  const requestByPosition = new Map(requests.map((r) => [r.position, r]));
  const used = new Set<number>();

  for (const candidate of candidates) {
    const result = validateCandidate(candidate, {
      requestByPosition,
      used,
      preparedByCompetency,
      transcriptsByReportId: args.transcriptsByReportId,
      sessions,
      model,
    });
    if (!result.ok) {
      discarded.push({ position: result.position, reason: result.reason });
      continue;
    }
    used.add(result.position);
    briefs.set(result.position, result.brief);
  }

  return { briefs, discarded, model };
}

type CandidateResult =
  | { ok: true; position: number; brief: VoiceDrillBrief }
  | { ok: false; position: number | null; reason: string };

/** Exported for the battery: every gate, run on one candidate. */
export function validateCandidate(
  candidate: unknown,
  ctx: {
    requestByPosition: ReadonlyMap<number, DrillRequest>;
    used: ReadonlySet<number>;
    preparedByCompetency: ReadonlyMap<CompetencyKey, ReadonlyArray<Pick<SessionMoment, "reportId" | "turnIndex">>>;
    transcriptsByReportId: ReadonlyMap<string, InterviewTranscript>;
    /** When present and non-empty, an unquoted prompt must be grounded in them. */
    sessions?: ReadonlyArray<DrillSessionContext>;
    model: string;
  },
): CandidateResult {
  if (!candidate || typeof candidate !== "object") return { ok: false, position: null, reason: "not an object" };
  const c = candidate as Record<string, unknown>;
  const position = typeof c.position === "number" ? c.position : null;
  if (position === null) return { ok: false, position: null, reason: "missing position" };
  const request = ctx.requestByPosition.get(position);
  if (!request) return { ok: false, position, reason: "position was not requested" };
  if (ctx.used.has(position)) return { ok: false, position, reason: "duplicate position" };

  const scenario = typeof c.scenario_prompt === "string" ? c.scenario_prompt.trim() : "";
  if (scenario.length < MIN_SCENARIO_LENGTH || scenario.length > MAX_SCENARIO_LENGTH) {
    return { ok: false, position, reason: `scenario_prompt length ${scenario.length} outside ${MIN_SCENARIO_LENGTH}-${MAX_SCENARIO_LENGTH}` };
  }

  const technique = allowedDrillTechniques(request.competencyKey).find((t) => t.id === c.technique_id);
  if (!technique) return { ok: false, position, reason: `technique_id ${JSON.stringify(c.technique_id)} is not in this competency's library` };

  const quotedText = typeof c.quoted_text === "string" ? c.quoted_text : null;
  const sourceReportId = typeof c.source_report_id === "string" ? c.source_report_id : null;
  const quotedTurnIndex = typeof c.quoted_turn_index === "number" ? c.quoted_turn_index : null;

  if (quotedText !== null) {
    if (!sourceReportId || quotedTurnIndex === null) {
      return { ok: false, position, reason: "quote without provenance" };
    }
    const supplied = (ctx.preparedByCompetency.get(request.competencyKey) ?? []).some(
      (m) => m.reportId === sourceReportId && m.turnIndex === quotedTurnIndex,
    );
    if (!supplied) return { ok: false, position, reason: "quote names a moment not supplied for this competency" };
    const transcript = ctx.transcriptsByReportId.get(sourceReportId);
    if (!transcript) return { ok: false, position, reason: "quote names a report with no transcript" };
    const verbatim = validateVerbatimQuote(quotedText, transcript, { expectedTurnIndex: quotedTurnIndex });
    if (!verbatim.ok) return { ok: false, position, reason: `${verbatim.reason}: ${verbatim.detail}` };
    if (!scenario.includes(quotedText)) return { ok: false, position, reason: "quote does not appear verbatim in the prompt" };
  }

  if (quotedText === null && ctx.sessions && ctx.sessions.length > 0 && !groundedInSessions(scenario, ctx.sessions)) {
    return { ok: false, position, reason: "prompt is not specific to the student's sessions (generic)" };
  }

  if (scenarioNamesATechnique(scenario, request.competencyKey)) {
    return { ok: false, position, reason: "scenario names a technique (the tip belongs in tipText, not the prompt)" };
  }

  const speech = validateCoachSpeech(scenario, {
    studentLine: quotedText ?? "",
    counterpartLine: null,
    studentAttempts: [],
  });
  if (!speech.ok) return { ok: false, position, reason: `${speech.reason}: ${speech.detail}` };

  return {
    ok: true,
    position,
    brief: {
      competencyKey: request.competencyKey,
      scenarioPrompt: scenario,
      tipText: technique.reminder,
      techniqueId: technique.id,
      promptBasis:
        quotedText !== null
          ? "MOMENT"
          : ctx.sessions && ctx.sessions.length > 0
            ? "SESSION"
            : request.theme
              ? "THEME"
              : "COMPETENCY",
      sourceReportId: quotedText !== null ? sourceReportId : null,
      quotedTurnIndex: quotedText !== null ? quotedTurnIndex : null,
      quotedText,
      generationModel: ctx.model,
    },
  };
}

const STOPWORDS = new Set([
  "about", "would", "could", "should", "there", "their", "which", "where", "these", "those", "think",
  "tell", "describe", "something", "situation", "example", "being", "while", "after", "before", "really",
]);

function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 5 && !STOPWORDS.has(w)),
  );
}

/**
 * PURE (D4 gate): an unquoted prompt counts as specific to the student when
 * it names a role or industry they practiced for, or shares at least two
 * content words with a question they were actually asked.
 */
/** PURE: a scenario must not name a library technique — that belongs on the live tip. */
export function scenarioNamesATechnique(scenario: string, competencyKey: CompetencyKey): boolean {
  const lower = scenario.toLowerCase();
  return techniquesForCompetency(competencyKey).some((t) => lower.includes(t.name.toLowerCase()));
}

export function groundedInSessions(scenario: string, sessions: ReadonlyArray<DrillSessionContext>): boolean {
  const lower = scenario.toLowerCase();
  const words = contentWords(scenario);
  return sessions.some((ctx) => {
    if (ctx.roleTitle && lower.includes(ctx.roleTitle.toLowerCase())) return true;
    if (ctx.industry && lower.includes(ctx.industry.toLowerCase())) return true;
    return ctx.questions.some((q) => {
      let shared = 0;
      for (const w of contentWords(q)) if (words.has(w)) shared += 1;
      return shared >= 2;
    });
  });
}

/**
 * Q2: the techniques a drill on this competency may use. A delivery drill may
 * use any delivery move; a CONTENT drill (every other competency) never gets
 * a body/voice-only technique (the checks' spoken-only exclusion).
 */
export function allowedDrillTechniques(competencyKey: CompetencyKey): readonly Technique[] {
  const library = techniquesForCompetency(competencyKey);
  return competencyKey === "delivery_presence" ? library : library.filter(isWrittenTechnique);
}

function fitWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z']+/)
      .filter((w) => w.length > 3 && !STOPWORDS.has(w) && !FIT_STOPWORDS.has(w))
      .map((w) => w.replace(/(ing|ed|es|s)$/, "").replace(/(.)\1$/, "$1")),
  );
}

const FIT_STOPWORDS = new Set(["your", "with", "that", "this", "them", "what", "when", "they", "from", "into", "then", "than", "said", "says", "focus", "answer", "seconds", "take", "loud", "out"]);

function stableHash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * PURE (Q2): allowed techniques ranked by fit — word overlap of name +
 * reminder with the scenario, with the weak-moment flag counted double. Ties
 * are ordered by a hash of the scenario text (content, not path position).
 */
export function rankDrillTechniques(
  competencyKey: CompetencyKey,
  scenario: string,
  flagTitles: readonly string[],
): Technique[] {
  const scenarioWords = fitWords(scenario);
  const flagWords = fitWords(flagTitles.join(" "));
  const seed = stableHash(scenario);
  return allowedDrillTechniques(competencyKey)
    .map((t) => {
      let score = 0;
      for (const w of fitWords(`${t.name} ${t.reminder}`)) {
        if (scenarioWords.has(w)) score += 1;
        if (flagWords.has(w)) score += 2;
      }
      return { t, score, tie: stableHash(`${seed}:${t.id}`) };
    })
    .sort((a, b) => b.score - a.score || a.tie - b.tie)
    .map((x) => x.t);
}
