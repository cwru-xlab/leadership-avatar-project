import type { InterviewCustomizationInput } from "@/lib/interview/customization";
import type { InstanceConfig, ResolvedSessionConfig } from "@/lib/engine/types";

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { createLLMStream, createSSEHeaders } from "../../llm/common";

import { resolveAttemptLanguage } from "@/lib/languages";
import {
  getInterviewType,
  initialProgress,
  type BehavioralCategory,
  type InterviewProgress,
} from "@/lib/interview/types";
import { resolveSessionConfig } from "@/lib/engine/resolve";
import { getEngineType } from "@/lib/engine/registry";
import { buildTurnMessages } from "@/lib/engine/prompts";
import {
  isInterviewIntegrityRequest,
  isThinkingTimeRequest,
  parseEngineTurn,
} from "@/lib/engine/turn-control";
import {
  computeDisengagementOverTranscript,
  cueAcceleration,
  parseDisengagementCue,
} from "@/lib/engine/disengagement";
import { resolveWalkOutReason } from "@/lib/engine/termination";
import {
  createWalkOutProof,
  verifyWalkOutProof,
} from "@/lib/engine/walk-out-proof";
import { getCurrentUser } from "@/lib/auth";
import { siteConfig } from "@/config/site";
import { prisma } from "@/lib/prisma";
import { loadDeckManifest } from "@/lib/deck/store";
import { resolveDeckFairValueBand } from "@/lib/pitch/fair-value-band";
import { asInputSnapshot } from "@/lib/report/snapshot";
import {
  ratchetHighWaterMark,
  resolveRevealedSlides,
} from "@/lib/pitch/slide-reveal";
import {
  appendServerVisibleTurns,
  emptyTechnicalEvidence,
  parseStoredTechnicalEvidence,
  replaceCandidateCheckpoints,
  validateTechnicalCheckpoints,
} from "@/lib/technical-interview/evidence";
import { TECHNICAL_CODING_LANGUAGE_PROFILE } from "@/lib/technical-interview/types";
import {
  buildTechnicalHint,
  categorizeTechnicalChatRequest,
  selectTechnicalHintTier,
  technicalHintRequestKey,
  technicalPolicyDirective,
  TECHNICAL_HINT_EXHAUSTED_REPLY,
  TECHNICAL_HISTORICAL_V1_HINT_UNAVAILABLE_REPLY,
} from "@/lib/technical-interview/chat-policy";
import type { TechnicalSessionContext } from "@/lib/technical-interview/prompts";
import { resolveTechnicalAssignment } from "@/lib/technical-interview/assignments.server";
import {
  countPlannedQuestions,
  resolveSessionLimit,
  type SessionLimitPhase,
} from "@/lib/interview/session-limit";
import {
  loadProblemTurnContext,
  recordProblemTurn,
  type ProblemTurnContext,
} from "@/lib/problem-interview/live.server";

export const maxDuration = 60;

interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

interface InterviewRequestInput {
  typeSlug?: unknown;
  resumeText?: unknown;
  progress?: unknown;
  startedAt?: unknown;
  customization?: unknown;
}

/**
 * Optional engine descriptor (plans 13-10 / 13-11 clients send this).
 * While those clients are pending, the legacy `interview` payload still
 * identifies an engine type for backward compatibility.
 */
interface EngineRequestInput {
  typeSlug?: unknown;
  instance?: unknown;
  customization?: unknown;
  /** Session-constant resume text (mirrors interview.resumeText). */
  resumeText?: unknown;
  /**
   * Per-turn state for the tail block. Clients send `{ progress, startedAt }`;
   * the route maps that into EngineTurnState (timing + optional time-budget
   * dates). Falls back to the legacy `interview` fields when absent.
   */
  turnState?: unknown;
}

interface EngineTurnStateInput {
  progress?: unknown;
  startedAt?: unknown;
  /** Epoch ms when the student's opening turn began (soft first-turn window). */
  firstTurnStartedAt?: unknown;
  /** True once the opening turn has been delivered (follow-up phase). */
  firstTurnDelivered?: unknown;
  /** One-shot client request after a server-confirmed crossing. */
  forceWalkOutFarewell?: unknown;
  /** Short-lived proof returned by the server for that crossing. */
  walkOutProof?: unknown;
}

const MAX_MESSAGE_LENGTH = 20_000;
const MAX_RESUME_TEXT_LENGTH = 60_000;
/**
 * Same ceiling as the resume text, declared as its own constant so a future
 * change to one does not silently move the other (quick task 003).
 */
const MAX_JOB_DESCRIPTION_TEXT_LENGTH = 60_000;

function isChatMessage(value: unknown): value is ChatMessageInput {
  if (!value || typeof value !== "object") return false;

  const message = value as Record<string, unknown>;

  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string" &&
    message.content.trim().length > 0 &&
    message.content.length <= MAX_MESSAGE_LENGTH
  );
}

function normalizeProgress(value: unknown): InterviewProgress {
  const fallback = initialProgress();

  if (!value || typeof value !== "object") return fallback;

  const progress = value as Partial<InterviewProgress>;
  const stages = [
    "opening",
    "resume",
    "behavioral",
    "role_specific",
    "closing",
  ] as const;
  const categories = [
    "conflict/disagreement",
    "failure/setback",
    "leadership without authority",
    "feedback received",
    "ambiguity",
    "teamwork",
  ] as const;

  const isCategory = (category: unknown): category is BehavioralCategory =>
    typeof category === "string" &&
    categories.includes(category as BehavioralCategory);
  const uniqueCategories = (items: unknown): BehavioralCategory[] =>
    Array.isArray(items) ? [...new Set(items.filter(isCategory))] : [];

  return {
    stage:
      typeof progress.stage === "string" &&
      stages.includes(progress.stage as (typeof stages)[number])
        ? (progress.stage as InterviewProgress["stage"])
        : fallback.stage,
    questionsAsked:
      typeof progress.questionsAsked === "number" &&
      Number.isFinite(progress.questionsAsked)
        ? Math.max(0, Math.min(20, Math.floor(progress.questionsAsked)))
        : fallback.questionsAsked,
    categoriesCovered: uniqueCategories(progress.categoriesCovered),
    dodgedCategories: uniqueCategories(progress.dodgedCategories),
    followUpsUsed:
      typeof progress.followUpsUsed === "number" &&
      Number.isFinite(progress.followUpsUsed)
        ? Math.max(0, Math.min(1, Math.floor(progress.followUpsUsed)))
        : fallback.followUpsUsed,
    // Absent on any session that started before this field existed, and on
    // every resumed checkpoint written before it — defaults to 0, which is
    // the safe direction: the stage advances a little later rather than
    // skipping ahead on a value that was never tracked.
    behavioralQuestionsAsked:
      typeof progress.behavioralQuestionsAsked === "number" &&
      Number.isFinite(progress.behavioralQuestionsAsked)
        ? Math.max(
            0,
            Math.min(20, Math.floor(progress.behavioralQuestionsAsked)),
          )
        : fallback.behavioralQuestionsAsked,
  };
}

function elapsedMinutes(startedAt: unknown): number {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return 0;

  return Math.max(0, Math.floor((Date.now() - startedAt) / 60_000));
}

function isInstanceConfig(value: unknown): value is InstanceConfig {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;

  return (
    kind === "none" ||
    kind === "case-study" ||
    kind === "pitch-elevator" ||
    kind === "pitch-deck" ||
    kind === "networking-persona" ||
    kind === "difficult-conversation"
  );
}

/**
 * Identify an engine type slug from either the new `engine` descriptor or the
 * legacy `interview` payload. Returns null when neither identifies a type —
 * that is the LEGACY ADMIN CASE path (client-supplied systemPrompt/roleContext).
 */
function extractTypeSlug(
  interview: InterviewRequestInput | undefined,
  engine: EngineRequestInput | undefined,
): string | undefined {
  if (engine && typeof engine.typeSlug === "string") return engine.typeSlug;
  if (interview && typeof interview.typeSlug === "string")
    return interview.typeSlug;

  return undefined;
}

/**
 * Wrap an LLM SSE stream so the final `end` event carries an optional
 * `termination` field derived via `parseEngineTurn`. Content deltas are
 * unchanged — today's clients still parse markers themselves. With
 * `avatarMayEnd: false` on every built-in type, `termination` is always null.
 * This route never ends a session.
 */
function attachTerminationToStream(
  stream: ReadableStream<Uint8Array>,
  config: ResolvedSessionConfig,
  parseOpts: {
    previousProgress?: InterviewProgress;
    hasResume?: boolean;
    targetQuestionCount?: number;
    assistantTurnCount?: number;
    transcript: ChatMessageInput[];
    elapsedSeconds: number;
    budgetSeconds: number | null;
    walkOutProofContext?: { userId: string; reportId: string };
    /**
     * True when the client requested the one-shot forced walk-out farewell
     * on THIS turn (`engineTurn.forceWalkOutFarewell === true`), regardless
     * of whether its proof verified. Lets the stream wrapper say so in
     * metadata when it did not verify, instead of silently degrading into
     * what looks like an ordinary reply (debug: elevator-walkout-dead-end).
     */
    walkOutFarewellRequested?: boolean;
    /** True once `forceWalkOutFarewell` verified and the directive was
     * actually injected into this turn's prompt. */
    walkOutFarewellVerified?: boolean;
    /**
     * Problem interviews: the loaded turn context. When present, the reply's
     * markers are reduced into the server-owned state before the `end` frame
     * goes out, and the public view rides on `metadata.problem`.
     */
    problemTurn?: { context: ProblemTurnContext; turnIndex: number };
    /**
     * Issue #122: where this turn stands against the advertised length,
     * derived before the turn from the session clock and progress. Anything
     * but "running" lets the completion marker through; "overtime" ends the
     * session on this reply even without the marker.
     */
    sessionLimitPhase?: SessionLimitPhase;
    /** The interviewer's own goodbye may end the session (at or near the limit). */
    sessionCloseAllowed?: boolean;
  },
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let accumulated = "";

  return new ReadableStream({
    async start(controller) {
      const reader = stream.getReader();

      try {
        for (;;) {
          const { done, value } = await reader.read();

          if (done) break;

          const chunk = decoder.decode(value, { stream: true });

          buffer += chunk;
          const lines = buffer.split("\n");

          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("data: ")) {
              let event: {
                type?: string;
                delta?: string;
                metadata?: Record<string, unknown>;
              } | null = null;

              try {
                event = JSON.parse(line.slice(6));
              } catch {
                // Pass through a malformed frame unchanged.
              }

              if (event) {
                if (event.type === "content" && event.delta) {
                  accumulated += event.delta;
                }
                if (event.type === "end") {
                  try {
                    // The provider output is not an authority. Its optional cue
                    // can only accelerate pressure already derived from the
                    // observed transcript, count, and server-side route state.
                    const cue = parseDisengagementCue(accumulated).cue;
                    const disengagement = computeDisengagementOverTranscript({
                      transcript: parseOpts.transcript,
                      elapsedSeconds: parseOpts.elapsedSeconds,
                      budgetSeconds: parseOpts.budgetSeconds,
                      assistantTurnCount: parseOpts.assistantTurnCount ?? 0,
                      threshold:
                        config.terminationPolicy.disengagementThreshold,
                      cueAccel: cueAcceleration(cue),
                      // Without the type's own profile this falls back to the
                      // shared defaults, where every Phase 20 cause is weight
                      // 0 — hostility would contribute nothing and the
                      // difficult-conversation walk-out could never fire. The
                      // pre-turn site below passes the same profile: a
                      // mismatch between the directive and the decision is
                      // exactly the defect class Phase 18's UAT surfaced.
                      weights:
                        config.terminationPolicy.disengagementWeights ??
                        undefined,
                    });
                    const limitPhase = parseOpts.sessionLimitPhase ?? "running";
                    const parsed = parseEngineTurn(accumulated, config, {
                      ...parseOpts,
                      disengagementValue: disengagement.value,
                      severeContent: disengagement.severe === true,
                      sessionLimitReached:
                        parseOpts.sessionCloseAllowed === true ||
                        limitPhase !== "running",
                    });

                    // Server-decided, from the type's own closed vocabulary.
                    const walkOutReason = resolveWalkOutReason({
                      policy: config.terminationPolicy,
                      dominantCauses: disengagement.dominantCauses,
                      severe: disengagement.severe,
                    });

                    const minimumTurns =
                      config.terminationPolicy.avatarEndFloor
                        ?.minAssistantTurns ?? 0;
                    // Severe content clears the floor (REQ-100). It reaches
                    // the threshold through the derived value itself
                    // (computeDisengagement's severe lift), never by
                    // bypassing derived evidence here.
                    const walkOutFinal =
                      config.terminationPolicy.disengagementThreshold !=
                        null &&
                      disengagement.crossed &&
                      (disengagement.severe ||
                        (parseOpts.assistantTurnCount ?? 0) >= minimumTurns);
                    const walkOutProof =
                      walkOutFinal && parseOpts.walkOutProofContext
                        ? await createWalkOutProof({
                            ...parseOpts.walkOutProofContext,
                            disengagement,
                            cue: parsed.disengagementCue,
                            assistantTurnCount:
                              parseOpts.assistantTurnCount ?? 0,
                            elapsedSeconds: parseOpts.elapsedSeconds,
                            reason: walkOutReason,
                          })
                        : null;
                    // A client that asked for the one-shot forced farewell
                    // but whose proof did not verify must be told so in
                    // metadata, not served a reply that LOOKS like an
                    // ordinary turn (debug: elevator-walkout-dead-end).
                    const walkOutFarewellDeclined =
                      parseOpts.walkOutFarewellRequested === true &&
                      parseOpts.walkOutFarewellVerified !== true;

                    // Problem interviews: record nudges / exhibit reveals /
                    // stage moves server-side, then tell the client what is
                    // now on screen. A failed write must not cost the turn.
                    let problemView: unknown = undefined;
                    if (parseOpts.problemTurn) {
                      try {
                        problemView = await recordProblemTurn({
                          context: parseOpts.problemTurn.context,
                          actions: parsed.problemActions ?? [],
                          replyText: parsed.cleanedText,
                          turnIndex: parseOpts.problemTurn.turnIndex,
                        });
                      } catch (problemError) {
                        console.error(
                          "problem interview turn record failed",
                          problemError,
                        );
                      }
                    }

                    // Issue #122 backstop: past the grace the tail told the
                    // model this reply IS the goodbye, so the session ends on
                    // it even if the marker was forgotten. A walk-out on the
                    // same turn keeps its own path.
                    const completionReason =
                      config.terminationPolicy.sessionLimit?.completionReason;
                    const termination =
                      parsed.termination ??
                      (limitPhase === "overtime" &&
                      completionReason &&
                      !walkOutFinal
                        ? { reason: completionReason }
                        : null);
                    const sessionComplete =
                      !walkOutFinal &&
                      completionReason != null &&
                      termination?.reason === completionReason;

                    event.metadata = {
                      ...(event.metadata ?? {}),
                      ...(problemView ? { problem: problemView } : {}),
                      termination,
                      ...(sessionComplete ? { sessionComplete: true } : {}),
                      disengagement,
                      disengagementCue: parsed.disengagementCue,
                      walkOutFinal,
                      walkOutProof,
                      // Surfaced so the client's existing coordination path
                      // sees severity and the reason without any new client
                      // logic — and without either becoming client-authored:
                      // finish reads both from the signed proof, never here.
                      walkOutSevere: disengagement.severe === true,
                      walkOutReason,
                      ...(walkOutFarewellDeclined
                        ? { walkOutFarewellDeclined: true }
                        : {}),
                    };
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
                    );
                    continue;
                  } catch (err) {
                    // Never silently drop a turn's end-of-stream metadata. A
                    // dropped "end" frame is indistinguishable, on the
                    // client, from an ordinary reply — and if that happens
                    // after a server-verified walk-out crossing already
                    // locked the controls, the student is trapped with no
                    // error anywhere (debug: elevator-walkout-dead-end).
                    console.error(
                      "walk-out end-of-turn metadata computation failed",
                      err,
                    );
                    event.metadata = {
                      ...(event.metadata ?? {}),
                      walkOutMetadataError: true,
                      ...(parseOpts.walkOutFarewellRequested === true
                        ? { walkOutFarewellDeclined: true }
                        : {}),
                    };
                    controller.enqueue(
                      encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
                    );
                    continue;
                  }
                }
              }
            }
            controller.enqueue(encoder.encode(`${line}\n`));
          }
        }

        if (buffer) {
          controller.enqueue(encoder.encode(buffer));
        }
      } finally {
        reader.releaseLock();
        controller.close();
      }
    },
  });
}

/** Legacy case-study / admin-case assembly — byte-identical to pre-Phase-13. */
function staticChatStream(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "content", delta: text })}\n\n`));
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "end", metadata: { technicalHint: true } })}\n\n`));
      controller.close();
    },
  });
}

function persistTechnicalAssistantReply(
  stream: ReadableStream<Uint8Array>,
  reportId: string,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  let reply = "";
  let buffer = "";
  const capture = (frame: string) => {
    const data = frame.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
    if (!data) return;
    try {
      const event = JSON.parse(data) as { type?: string; delta?: string };
      if (event.type === "content" && event.delta) reply += event.delta;
    } catch { /* preserve malformed provider frames unchanged */ }
  };
  return stream.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) capture(frame);
      controller.enqueue(chunk);
    },
    async flush() {
      buffer += decoder.decode();
      if (buffer) capture(buffer);
      if (!reply.trim()) return;
      const report = await prisma.interactionReport.findFirst({
        where: { id: reportId, status: "IN_PROGRESS" },
        select: { technicalEvidence: true },
      });
      if (!report) return;
      await prisma.interactionReport.update({
        where: { id: reportId },
        data: { technicalEvidence: appendServerVisibleTurns(report.technicalEvidence, [{ role: "assistant", content: reply }]) as unknown as Prisma.InputJsonValue },
      });
    },
  }));
}

function assembleLegacyCaseStudyPrompt(
  systemPrompt: unknown,
  roleContext:
    | { roleName?: string; additionalInfo?: string }
    | null
    | undefined,
  languageName: string,
): string {
  const styleGuide = `## Reply Style
- Speak naturally and conversationally, like a real person in a meeting or interview
- Make the exchange feel relational: respond to one concrete detail before moving on (for example, "That sounds like a tough handoff. What happened next?") instead of using scripted acknowledgments
- Keep responses short and to the point — 1 to 3 sentences unless more detail is truly needed
- Avoid bullet points, formal headings, or structured lists in your replies
- Never start with filler phrases like "Certainly!", "Great question!", or "Of course!"
- Do not restate, summarize, or paraphrase what the participant just said; acknowledge it briefly, then add a new question or value
- If you don't know something, say so simply and move on`;

  // ── CACHE PREFIX ──────────────────────────────────────────────────────
  // Everything below must be byte-identical across every turn of a given
  // (case, role) pair, or OpenAI's automatic prefix cache will miss.
  // NEVER interpolate per-turn values (timestamps, turn counts, user names).
  // Stating the language explicitly keeps a misrecognized turn from pulling
  // the reply into another language. It is constant for an attempt, so it is
  // safe inside the cache prefix.
  const languageRule =
    `## Language\nConduct this conversation entirely in ${languageName}. ` +
    `If a message appears to be in another language, treat it as a ` +
    `speech-to-text error and continue in ${languageName}.`;

  const staticParts: string[] = [styleGuide.trim(), languageRule];

  if (roleContext) {
    staticParts.push(
      `You are playing the role of "${roleContext.roleName}" in a case study simulation.`,
      roleContext.additionalInfo || "",
    );
  }
  staticParts.push(
    (typeof systemPrompt === "string" ? systemPrompt : "") ||
      "You are a helpful assistant.",
  );

  return staticParts.filter(Boolean).join("\n\n");
  // ── END CACHE PREFIX ──────────────────────────────────────────────────
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      messages,
      systemPrompt,
      roleContext,
      language,
      interview,
      engine,
      revealedSlideIndex,
      reportId: rawReportId,
      technicalHintRequestId,
      // Technical coding: the editor's current source, sent with each turn so
      // the interviewer sees the latest code (G9). Same validator as the
      // checkpoint route; optional, so an older client still works.
      technicalCheckpoints: rawTechnicalCheckpoints,
      // TOP-LEVEL, not nested under `interview`/`engine`: this is what
      // PracticeSessionShell's existing `...extraChatBody` spread produces, so
      // the shell needs no edit (quick task 003, decision 4).
      jobDescriptionText: rawJobDescriptionText,
    } = body;
    const token = request.cookies.get(siteConfig.auth.cookie.name)?.value;
    const currentUser = await getCurrentUser(token || "");
    const attemptLanguage = resolveAttemptLanguage(language);

    if (
      !Array.isArray(messages) ||
      messages.length === 0 ||
      !messages.every(isChatMessage)
    ) {
      return NextResponse.json(
        { error: "Messages must be a non-empty array of valid chat messages" },
        { status: 400 },
      );
    }

    const interviewInput = interview as InterviewRequestInput | undefined;
    const engineInput = engine as EngineRequestInput | undefined;
    const typeSlug = extractTypeSlug(interviewInput, engineInput);

    // A client that sends neither `interview` nor `engine` takes today's
    // generic path with its own systemPrompt/roleContext — the LEGACY ADMIN
    // CASE path. Do not require an engine type.
    const wantsEngineType =
      Boolean(interview) || Boolean(engineInput?.typeSlug);

    let sessionConfig: ResolvedSessionConfig | null = null;

    if (wantsEngineType) {
      // `resolveSessionConfig` is re-run every turn and is pure — that is
      // deliberate and is what keeps the OpenAI prefix cache safe under
      // customization. The customization is resolved once on the picker page,
      // the client resends the identical payload every turn, and the resolver
      // is pure — so the assembled prefix is byte-identical for the whole
      // session. Any field not found in the curated lists silently falls back
      // to the preset default, which is what keeps a hostile or stale payload
      // from both poisoning the prompt AND from varying turn-to-turn.
      // (Same intent as the former resolveInterviewType comment on this route.)
      const customization =
        (engineInput?.customization as
          | InterviewCustomizationInput
          | undefined) ??
        (interviewInput?.customization as
          | InterviewCustomizationInput
          | undefined);
      const instance = isInstanceConfig(engineInput?.instance)
        ? engineInput!.instance
        : undefined;

      const resolved = resolveSessionConfig(typeSlug, {
        customization,
        instance,
      });

      if (!resolved.ok) {
        // Keep the existing status and message so no client's error handling changes.
        return NextResponse.json(
          { error: "Unknown interview type" },
          { status: 400 },
        );
      }
      sessionConfig = resolved.config;
    }

    // A proof may bind only to an in-progress report the authenticated caller
    // owns. Never sign a raw browser-supplied report id.
    // Also loaded for session-limit types (#122): the report's persisted
    // clock is the fallback for the length check.
    const walkOutReport =
      (sessionConfig?.terminationPolicy.disengagementThreshold != null ||
        sessionConfig?.terminationPolicy.sessionLimit != null) &&
      currentUser &&
      typeof rawReportId === "string"
        ? await prisma.interactionReport.findFirst({
            where: {
              id: rawReportId,
              userId: currentUser.id,
              status: "IN_PROGRESS",
            },
            select: {
              id: true,
              startedAt: true,
              timeBudgetSeconds: true,
            },
          })
        : null;

    let fullMessages: Array<{
      role: "system" | "user" | "assistant";
      content: string;
    }>;
    let interviewStyleTurnControl = false;
    let technicalStaticReply: string | null = null;
    let technicalReportId: string | null = null;
    let parseOpts: {
      previousProgress?: InterviewProgress;
      hasResume?: boolean;
      targetQuestionCount?: number;
      assistantTurnCount?: number;
      transcript: ChatMessageInput[];
      elapsedSeconds: number;
      budgetSeconds: number | null;
      walkOutProofContext?: { userId: string; reportId: string };
      walkOutFarewellRequested?: boolean;
      walkOutFarewellVerified?: boolean;
      problemTurn?: { context: ProblemTurnContext; turnIndex: number };
      sessionLimitPhase?: SessionLimitPhase;
      sessionCloseAllowed?: boolean;
    } | null = null;

    if (sessionConfig) {
      // Prefer engine-descriptor fields (13-10+ clients); fall back to the
      // legacy interview payload so InterviewSessionShell stays byte-stable
      // until 13-13 deletes it.
      const engineTurn =
        engineInput?.turnState && typeof engineInput.turnState === "object"
          ? (engineInput.turnState as EngineTurnStateInput)
          : undefined;
      const rawResume =
        typeof engineInput?.resumeText === "string"
          ? engineInput.resumeText
          : typeof interviewInput?.resumeText === "string"
            ? interviewInput.resumeText
            : "";
      let resumeText = rawResume.slice(0, MAX_RESUME_TEXT_LENGTH);
      // Legacy fallback only. For a started, owned interview below, this is
      // replaced with the session snapshot so the prompt cannot vary by turn.
      let jobDescriptionText = (
        typeof rawJobDescriptionText === "string" ? rawJobDescriptionText : ""
      ).slice(0, MAX_JOB_DESCRIPTION_TEXT_LENGTH);
      const progress = normalizeProgress(
        engineTurn?.progress ?? interviewInput?.progress,
      );
      const startedAt = engineTurn?.startedAt ?? interviewInput?.startedAt;
      const isInterview = Boolean(getInterviewType(sessionConfig.typeSlug));
      let technicalSession: TechnicalSessionContext | null = null;
      let technicalDirective: string | undefined;
      let technicalCode: { languageLabel: string; source: string } | undefined;

      // Technical coding accepts exactly one fresh candidate message. The
      // persisted server transcript supplies all prior context; browser-provided
      // assistant history is never read or stored.
      if (sessionConfig.typeSlug === "technical-coding") {
        if (!currentUser || typeof rawReportId !== "string") return NextResponse.json({ error: "Report not found" }, { status: 404 });
        if (messages.length !== 1 || messages[0]?.role !== "user") return NextResponse.json({ error: "Submit one candidate message per coding turn" }, { status: 400 });
        const report = await prisma.interactionReport.findFirst({
          where: { id: rawReportId, userId: currentUser.id, typeSlug: "technical-coding", status: "IN_PROGRESS" },
          select: { id: true, inputSnapshot: true, technicalEvidence: true },
        });
        const snapshot = report ? asInputSnapshot(report.inputSnapshot) : null;
        if (!report || snapshot?.kind !== "technical-coding") return NextResponse.json({ error: "Technical assignment is unavailable." }, { status: 409 });
        technicalSession = { assignment: snapshot.assignment, language: snapshot.language };
        technicalReportId = report.id;
        // Prefer the authenticated, persisted setup inputs over anything the
        // browser sent this turn, so the prompt prefix is genuinely
        // session-constant and byte-identical for prefix caching. The posting
        // is interviewer context only — it reaches the live prompt here and
        // never the evaluator's context.
        resumeText = (snapshot.resumeText ?? "").slice(0, MAX_RESUME_TEXT_LENGTH);
        jobDescriptionText = (snapshot.jobDescriptionText ?? "").slice(
          0,
          MAX_JOB_DESCRIPTION_TEXT_LENGTH,
        );
        const latestUser = messages[0];
        const stored = parseStoredTechnicalEvidence(report.technicalEvidence) ?? emptyTechnicalEvidence();
        const sentCheckpoints =
          rawTechnicalCheckpoints === undefined ? null : validateTechnicalCheckpoints(rawTechnicalCheckpoints);
        if (sentCheckpoints && !sentCheckpoints.ok) return NextResponse.json({ error: sentCheckpoints.error }, { status: 400 });
        // The code as of this message: it also sharpens the hint-tier inference below.
        const prior = sentCheckpoints?.ok ? replaceCandidateCheckpoints(stored, sentCheckpoints.value) : stored;
        const latestSource = prior.checkpoints.at(-1)?.source;
        if (latestSource?.trim()) {
          technicalCode = {
            languageLabel: TECHNICAL_CODING_LANGUAGE_PROFILE[snapshot.language].label,
            source: latestSource,
          };
        }
        // Role and content only: stored turns carry a server timestamp, and
        // the model API rejects unknown message fields.
        const serverTranscript = [
          ...prior.visibleTurns.map(({ role, content }) => ({ role, content })),
          { role: latestUser.role, content: latestUser.content },
        ];
        const category = categorizeTechnicalChatRequest(latestUser.content);
        if (category === "hint_request") {
          const requestKey = technicalHintRequestKey(latestUser.content, technicalHintRequestId);
          const resolvedAssignment = resolveTechnicalAssignment(snapshot.assignmentId, snapshot.assignmentVersion, snapshot.assignmentHash);
          if (!resolvedAssignment) return NextResponse.json({ error: "Technical assignment is unavailable." }, { status: 409 });
          if (resolvedAssignment.historicalV1) {
            // Never replay or allocate current authored hints for v1 snapshots.
            technicalStaticReply = TECHNICAL_HISTORICAL_V1_HINT_UNAVAILABLE_REPLY;
          } else {
            const existing = await prisma.technicalInterviewHint.findUnique({ where: { reportId_requestKey: { reportId: report.id, requestKey } } });
            if (existing) {
              technicalStaticReply = existing.hintText;
            } else {
              const privateAssignment = resolvedAssignment.assignment;

              // A unique (reportId, tier) constraint can race when two distinct
            // browser requests arrive together. Re-read the issued tiers once
            // after a collision; identical retries still replay by request key.
            for (let attempt = 0; attempt < 2 && !technicalStaticReply; attempt += 1) {
              const issued = await prisma.technicalInterviewHint.findMany({
                where: { reportId: report.id },
                select: { tier: true },
              });
              const tier = selectTechnicalHintTier(
                privateAssignment,
                prior.checkpoints,
                issued.map((hint) => hint.tier),
              );
              if (!tier) {
                technicalStaticReply = TECHNICAL_HINT_EXHAUSTED_REPLY;
                break;
              }
              try {
                const hint = await prisma.technicalInterviewHint.create({
                  data: {
                    reportId: report.id,
                    requestKey,
                    tier,
                    hintText: buildTechnicalHint(privateAssignment, tier),
                  },
                });
                technicalStaticReply = hint.hintText;
              } catch {
                const replay = await prisma.technicalInterviewHint.findUnique({ where: { reportId_requestKey: { reportId: report.id, requestKey } } });
                if (replay) technicalStaticReply = replay.hintText;
              }
            }
              technicalStaticReply ??= "A hint request is already being processed. Please try again.";
            }
          }
        } else if (category === "solution_request") {
          technicalStaticReply = "I can’t provide a solution or pseudocode. Talk me through the contract, boundary cases, and the tradeoffs you are considering.";
        } else {
          technicalDirective = technicalPolicyDirective(category);
        }
        // Persist this candidate turn before any model call; the streamed reply
        // is appended by the server-only stream wrapper below.
        await prisma.interactionReport.update({
          where: { id: report.id },
          data: { technicalEvidence: appendServerVisibleTurns(prior, [latestUser]) as unknown as Prisma.InputJsonValue },
        });
        // Only the server transcript may reach the model.
        messages.splice(0, messages.length, ...serverTranscript);
      }

      // An interview's job posting is captured at session start. Prefer that
      // authenticated, persisted value over a browser-supplied turn payload so
      // the interviewer context is genuinely session-constant. Keep the
      // client value only for legacy turns that have no owned report.
      if (isInterview && currentUser && typeof rawReportId === "string") {
        const report = await prisma.interactionReport.findFirst({
          where: { id: rawReportId, userId: currentUser.id },
          select: { inputSnapshot: true },
        });
        const snapshot = report ? asInputSnapshot(report.inputSnapshot) : null;
        if (snapshot?.kind === "interview") {
          jobDescriptionText = snapshot.jobDescriptionText ?? "";
        }
      }

      interviewStyleTurnControl = isInterview;

      // Problem interviews: the question pinned at session start, re-read
      // from the owned report every turn (never from the browser), so the
      // prompt prefix is byte-identical and the exhibits match the evaluator's.
      let problemContext: ProblemTurnContext | null = null;
      const problemSpec = getEngineType(sessionConfig.typeSlug)?.problemInterview;
      if (problemSpec) {
        problemContext =
          currentUser && typeof rawReportId === "string"
            ? await loadProblemTurnContext({
                userId: currentUser.id,
                reportId: rawReportId,
                typeSlug: sessionConfig.typeSlug,
                frameworks: problemSpec.frameworks,
              })
            : null;
        if (!problemContext) {
          return NextResponse.json(
            { error: "This interview's problem is unavailable." },
            { status: 409 },
          );
        }
      }

      if (isInterview) {
        const hasUser = messages.some((m) => m.role === "user");

        if (!hasUser) {
          return NextResponse.json(
            { error: "An interview turn must include a candidate message" },
            { status: 400 },
          );
        }
      }

      const targetMinutes =
        sessionConfig.limits.targetMinutes ??
        getInterviewType(sessionConfig.typeSlug)?.targetMinutes ??
        0;

      const startedAtDate =
        typeof startedAt === "number" && Number.isFinite(startedAt)
          ? new Date(startedAt)
          : undefined;
      // Enforcement inputs use the report's persisted clock, never the client
      // timing state that still exists solely to phrase the prompt tail.
      const walkOutStartedAt = walkOutReport?.startedAt;
      // Issue #122: the advertised length. Measured from the client's session
      // start (what the on-screen clock shows), falling back to the report's
      // persisted start. A client can only end its own session sooner by
      // lying, and finish re-checks against the server clock.
      const limitStartedAtMs =
        startedAtDate?.getTime() ?? walkOutStartedAt?.getTime();
      const sessionLimit = resolveSessionLimit({
        policy: sessionConfig.terminationPolicy.sessionLimit,
        elapsedSeconds:
          limitStartedAtMs != null
            ? Math.round((Date.now() - limitStartedAtMs) / 1000)
            : 0,
        targetMinutes,
        // Markers are unreliable and stripped from history, so the text count
        // (follow-ups excluded) backs up the marker-reduced progress.
        questionsAsked: Math.max(
          progress.questionsAsked,
          countPlannedQuestions(messages),
        ),
        targetQuestionCount: sessionConfig.limits.targetQuestionCount,
      });

      const firstTurnStartedAtRaw = engineTurn?.firstTurnStartedAt;
      const firstTurnStartedAtDate =
        typeof firstTurnStartedAtRaw === "number" &&
        Number.isFinite(firstTurnStartedAtRaw)
          ? new Date(firstTurnStartedAtRaw)
          : undefined;
      const firstTurnDelivered = engineTurn?.firstTurnDelivered === true;
      const forceWalkOutFarewell =
        engineTurn?.forceWalkOutFarewell === true &&
        currentUser !== null &&
        typeof rawReportId === "string" &&
        Boolean(
          await verifyWalkOutProof({
            token: engineTurn?.walkOutProof,
            userId: currentUser.id,
            reportId: rawReportId,
          }),
        );

      // Networking (16-07/16-08): characterId and brought-in persona text travel
      // in the wizard customization bag — not on InterviewCustomizationInput —
      // and are threaded into liveSystemPrompt via AssembleSystemPromptOpts.
      const rawCustomizationBag =
        engineInput?.customization &&
        typeof engineInput.customization === "object"
          ? (engineInput.customization as Record<string, unknown>)
          : interviewInput?.customization &&
              typeof interviewInput.customization === "object"
            ? (interviewInput.customization as Record<string, unknown>)
            : null;
      const networkingCharacterId =
        typeof rawCustomizationBag?.characterId === "string"
          ? rawCustomizationBag.characterId
          : null;
      const networkingPersonaText =
        typeof rawCustomizationBag?.distilledPersona === "string"
          ? rawCustomizationBag.distilledPersona
          : null;
      const networkingDisplayName =
        typeof rawCustomizationBag?.personaDisplayName === "string"
          ? rawCustomizationBag.personaDisplayName
          : null;

      // Pitch-deck only: hydrate slide text from private storage, then ratchet
      // the high-water mark into the tail. The live shell intentionally sends
      // `slideTexts: []` (14-12) — never trust client texts for admission.
      // Interview / case-study paths are untouched below.
      let revealedSlides: { index: number; text: string }[] | undefined;
      let slideCountForTail: number | undefined;

      // Elevator: the listener is whoever the report's snapshot pinned at start,
      // re-read per turn like the job posting above, so a reconnect keeps the
      // same person and the prompt prefix stays byte-identical (REQ-73). Never
      // the client's value: the browser does not know who a blind listener is.
      if (sessionConfig.instance.kind === "pitch-elevator") {
        const report =
          currentUser && typeof rawReportId === "string"
            ? await prisma.interactionReport.findFirst({
                where: { id: rawReportId, userId: currentUser.id },
                select: { inputSnapshot: true },
              })
            : null;
        const snapshot = report ? asInputSnapshot(report.inputSnapshot) : null;
        sessionConfig = {
          ...sessionConfig,
          instance: {
            ...sessionConfig.instance,
            listenerPersonaId:
              snapshot?.kind === "pitch" && snapshot.listenerPersona
                ? snapshot.listenerPersona
                : undefined,
          },
        };
      }

      if (sessionConfig.instance.kind === "pitch-deck") {
        let stored: number | null = null;
        let reportStartedAt: Date | null = null;
        let priorReveals: unknown = null;
        let ownedReportId: string | null = null;
        let deckOwnerId: string | null = null;
        // The `kind === "pitch-deck"` narrowing above is lost at the
        // `sessionConfig` reassignment below, so carry the slide count in a
        // local the compiler can still see. Hydration updates both.
        let deckSlideCount = sessionConfig.instance.slideCount;

        const reportId =
          typeof rawReportId === "string" && rawReportId.length > 0
            ? rawReportId
            : null;

        try {
          if (currentUser) {
            deckOwnerId = currentUser.id;

            if (reportId) {
              const report = await prisma.interactionReport.findFirst({
                where: { id: reportId, userId: currentUser.id },
                select: {
                  id: true,
                  slideHighWaterMark: true,
                  slideReveals: true,
                  startedAt: true,
                },
              });

              if (report) {
                ownedReportId = report.id;
                stored = report.slideHighWaterMark;
                priorReveals = report.slideReveals;
                reportStartedAt = report.startedAt;
              }
            }
          }
        } catch (err) {
          console.error(
            "pitch-deck slide mark load failed; proceeding in-memory",
            err,
          );
        }

        // 14-11: read slide text from private deck storage, not the client.
        // Also inject the server-only fair-value band so the cache prefix is
        // the real band every turn (client omits it on purpose).
        if (deckOwnerId) {
          try {
            const manifest = await loadDeckManifest(
              deckOwnerId,
              sessionConfig.instance.deckId,
            );
            if (manifest && manifest.slideCount > 0) {
              const slideTexts = manifest.slides.map((slide) =>
                typeof slide.text === "string" ? slide.text : "",
              );
              const band = resolveDeckFairValueBand(sessionConfig.typeSlug, {
                slideCount: manifest.slideCount,
              });
              sessionConfig = {
                ...sessionConfig,
                instance: {
                  ...sessionConfig.instance,
                  slideCount: manifest.slideCount,
                  slideTexts,
                  ...(band ? { fairValueBand: band } : {}),
                },
              };
              deckSlideCount = manifest.slideCount;
            }
          } catch (err) {
            console.error(
              "pitch-deck slide text hydrate failed; continuing without texts",
              err,
            );
          }
        }

        const slideCount = deckSlideCount;

        // revealedSlideIndex is an INPUT to the ratchet only — never used raw.
        const { mark, advanced } = ratchetHighWaterMark({
          stored,
          requested: revealedSlideIndex,
          slideCount,
        });

        if (advanced && mark !== null && ownedReportId) {
          try {
            const prior = Array.isArray(priorReveals)
              ? (priorReveals as Array<{
                  index: number;
                  atTurnIndex: number;
                  atElapsedSeconds: number;
                }>)
              : [];
            const atTurnIndex = messages.filter(
              (m: { role: string }) => m.role === "user",
            ).length;
            const atElapsedSeconds = reportStartedAt
              ? Math.round((Date.now() - reportStartedAt.getTime()) / 1000)
              : 0;

            await prisma.interactionReport.update({
              where: { id: ownedReportId },
              data: {
                slideHighWaterMark: mark,
                slideReveals: [
                  ...prior,
                  { index: mark, atTurnIndex, atElapsedSeconds },
                ] as unknown as Prisma.InputJsonValue,
              },
            });
          } catch (err) {
            // Transient DB error must not drop the student's turn — checkpoint
            // (14-05) is the durability backstop.
            console.error(
              "pitch-deck slide mark persist failed; using in-memory mark",
              err,
            );
          }
        }

        revealedSlides = resolveRevealedSlides({
          config: sessionConfig,
          mark,
        });
        slideCountForTail = slideCount;
      }

      // Include the assistant reply now being produced: the policy floor counts
      // this reply, and the near-threshold directive must use server-derived
      // transcript facts rather than a browser-provided score.
      const assistantTurnCount =
        messages.filter((m) => m.role === "assistant").length + 1;
      const elapsedSeconds = walkOutStartedAt
        ? Math.max(0, Math.round((Date.now() - walkOutStartedAt.getTime()) / 1000))
        : 0;
      const disengagementThreshold =
        sessionConfig.terminationPolicy.disengagementThreshold;
      // Same weight profile as the post-stream decision site. If these two
      // diverge, the tail directive and the actual walk-out decision disagree
      // — the defect class Phase 18's UAT surfaced at the integration seam.
      const preTurnDisengagement =
        disengagementThreshold != null
          ? computeDisengagementOverTranscript({
              transcript: messages,
              elapsedSeconds,
              budgetSeconds:
                walkOutReport?.timeBudgetSeconds ??
                sessionConfig.timeBudget.totalSeconds,
              assistantTurnCount,
              threshold: disengagementThreshold,
              weights:
                sessionConfig.terminationPolicy.disengagementWeights ??
                undefined,
            })
          : null;
      const nearWalkOutThreshold =
        preTurnDisengagement != null &&
        preTurnDisengagement.value >= Math.max(0, disengagementThreshold! - 0.1);
      // Recomputed from THIS site's own derived result — never carried from
      // the client — so the farewell cites a reason the type declares.
      const preTurnWalkOutReason =
        preTurnDisengagement != null
          ? resolveWalkOutReason({
              policy: sessionConfig.terminationPolicy,
              dominantCauses: preTurnDisengagement.dominantCauses,
              severe: preTurnDisengagement.severe,
            })
          : null;

      const built = buildTurnMessages({
        config: sessionConfig,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        turnState: {
          progress,
          timing: {
            elapsedMinutes: elapsedMinutes(startedAt),
            targetMinutes,
            redirectMetaRequest: (() => {
              const latestUser = [...messages]
                .reverse()
                .find((m) => m.role === "user");

              return latestUser
                ? isInterviewIntegrityRequest(latestUser.content)
                : false;
            })(),
            candidateThinking: (() => {
              const latestUser = [...messages]
                .reverse()
                .find((m) => m.role === "user");

              return latestUser ? isThinkingTimeRequest(latestUser.content) : false;
            })(),
            // The turn about to be generated. Lets the problem block compare
            // against state.lastNudgedTurnIndex and withhold the nudge list
            // for one turn after a nudge — the same index recordProblemTurn
            // stores, so the two cannot disagree.
            turnIndex: assistantTurnCount,
            sessionLimit: sessionLimit.phase,
          },
          // Non-interview types that declare a time budget / first-turn window
          // read these in buildTailBlock; interview types ignore them (timing
          // lives in buildProgressBlock).
          startedAt: startedAtDate,
          now: startedAtDate ? new Date() : undefined,
          firstTurn: firstTurnStartedAtDate
            ? {
                startedAt: firstTurnStartedAtDate,
                deliveredAt: firstTurnDelivered
                  ? (startedAtDate ?? new Date())
                  : undefined,
              }
            : undefined,
          ...(nearWalkOutThreshold || forceWalkOutFarewell
            ? {
                walkOut: {
                  nearThreshold: nearWalkOutThreshold,
                  forceFarewell: forceWalkOutFarewell,
                  reason: preTurnWalkOutReason,
                },
              }
            : {}),
          ...(revealedSlides !== undefined
            ? { revealedSlides, slideCount: slideCountForTail }
            : {}),
          ...(technicalDirective ? { technicalDirective } : {}),
          ...(technicalCode ? { technicalCode } : {}),
          ...(problemContext
            ? {
                problem: {
                  state: problemContext.snapshot.state,
                  question: problemContext.question,
                  framework: problemContext.framework,
                },
              }
            : {}),
        },
        language: attemptLanguage,
        resumeText,
        jobDescriptionText,
        systemPrompt:
          typeof systemPrompt === "string" ? systemPrompt : undefined,
        roleContext: roleContext ?? null,
        characterId: networkingCharacterId,
        networkingPersona: networkingPersonaText,
        networkingDisplayName,
        technicalSession,
        problem: problemContext
          ? { question: problemContext.question, framework: problemContext.framework }
          : null,
      });

      fullMessages = built.messages;
      parseOpts = {
        previousProgress: progress,
        hasResume: Boolean(resumeText.trim()),
        targetQuestionCount:
          sessionConfig.limits.targetQuestionCount ??
          getInterviewType(sessionConfig.typeSlug)?.targetQuestionCount ??
          9,
        assistantTurnCount,
        transcript: messages,
        elapsedSeconds,
        budgetSeconds:
          walkOutReport?.timeBudgetSeconds ??
          sessionConfig.timeBudget.totalSeconds,
        walkOutFarewellRequested: engineTurn?.forceWalkOutFarewell === true,
        walkOutFarewellVerified: forceWalkOutFarewell,
        sessionLimitPhase: sessionLimit.phase,
        sessionCloseAllowed: sessionLimit.closeAllowed,
        ...(problemContext
          ? { problemTurn: { context: problemContext, turnIndex: assistantTurnCount } }
          : {}),
        ...(walkOutReport
          ? {
              walkOutProofContext: {
                userId: currentUser!.id,
                reportId: walkOutReport.id,
              },
            }
          : {}),
      };
    } else {
      // Legacy admin/cohort case path — client-supplied strings, no engine type.
      const fullSystemPrompt = assembleLegacyCaseStudyPrompt(
        systemPrompt,
        roleContext,
        attemptLanguage.name,
      );

      fullMessages = [
        { role: "system", content: fullSystemPrompt }, // Must stay at index 0 for caching
        ...messages,
      ];
    }

    if (technicalStaticReply) {
      if (technicalReportId) {
        const report = await prisma.interactionReport.findFirst({ where: { id: technicalReportId, status: "IN_PROGRESS" }, select: { technicalEvidence: true } });
        if (report) await prisma.interactionReport.update({ where: { id: technicalReportId }, data: { technicalEvidence: appendServerVisibleTurns(report.technicalEvidence, [{ role: "assistant", content: technicalStaticReply }]) as unknown as Prisma.InputJsonValue } });
      }
      return new Response(staticChatStream(technicalStaticReply), { headers: createSSEHeaders() });
    }

    const stream = createLLMStream(fullMessages, "gpt-4.1", {
      // 320 was tight for an interviewer question PLUS the mandatory
      // turn-control marker line. A reply that hit the cap lost the marker,
      // and a missing marker stops progress advancing — so the cap was
      // silently breaking the interview state machine. 520 leaves real
      // headroom; the prompt still constrains the model to short turns.
      maxTokens: interviewStyleTurnControl ? 520 : 1000,
    });

    const responseStream = sessionConfig && parseOpts
      ? attachTerminationToStream(stream, sessionConfig, parseOpts)
      : stream;
    const persistedStream = technicalReportId
      ? persistTechnicalAssistantReply(responseStream, technicalReportId)
      : responseStream;

    return new Response(persistedStream, { headers: createSSEHeaders() });
  } catch (error) {
    console.error("Error in interaction chat:", error);

    return NextResponse.json(
      { error: "Failed to generate response" },
      { status: 500 },
    );
  }
}
