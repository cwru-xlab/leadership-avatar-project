/**
 * One evaluation runner for every engine-backed interaction type (REQ-59).
 *
 * `runAndPersistEvaluation` turns a stored transcript into a READY or FAILED
 * `InteractionReport` row. Never throws, never leaves the row PENDING, never
 * invents `terminationReason` / `outcome` (the finish route owns those).
 *
 * Transcript derivation keeps BOTH of today's code paths (research Section A,
 * divergence 4):
 *   - `transcriptKey` present → S3 interview transcript via
 *     `getInterviewTranscript(userId, reportId)`
 *   - `interactionLogId` + `studentEmail` present → S3 InteractionLog, then
 *     roleInteractions (preferred) or events (fallback)
 *
 * Visual/Vocal four-state resolution runs UNCONDITIONALLY for every type
 * (REQ-72). The `cameraMode === null` legacy guard (REQ-48) leaves both
 * unscored-reason columns null.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { s3Storage } from "@/lib/s3-client";
import { formatTranscriptForEvaluator, type InterviewTranscript } from "@/lib/interview/transcript";
import { asVisualMetrics, asVocalMetrics } from "@/lib/metrics/ingest";
import {
  resolveVisualOutcome,
  resolveVocalOutcome,
} from "@/lib/metrics/coverage";
import type { CameraMode } from "@/lib/metrics/types";
import { loadDeckManifest } from "@/lib/deck/store";
import { resolveDifficultConversationInstance } from "@/lib/difficult-conversation/resolve-instance";
import { resolveDeckFairValueBand } from "@/lib/pitch/fair-value-band";
import { deckModeNegotiates } from "@/lib/pitch/deck-modes";
import { DECK_ENVELOPE_SECONDS } from "@/lib/pitch/session-length";
import {
  asInputSnapshot,
  type DifficultConversationInputSnapshot,
  type InputSnapshot,
  type PitchInputSnapshot,
  type ScenarioInputSnapshot,
} from "@/lib/report/snapshot";
import { asDisengagementDeclineRecord } from "@/lib/report/dto";
import { asTechnicalEvidence } from "@/lib/technical-interview/evidence";
import {
  finalizeCodingStepsOutcome,
  locateHintTurns,
  type TechnicalHintEvidence,
} from "@/lib/technical-interview/grading";
import { recordLiveSessionContributions } from "@/lib/mastery/from-report";
import { findProblemQuestion } from "@/lib/problem-interview/banks.server";
import { buildProblemEvaluatorBrief } from "@/lib/problem-interview/prompts";
import {
  asProcessStepResults,
  finalizeProblemOutcome,
} from "@/lib/problem-interview/outcome";
import { deriveProcessRigorScore } from "@/lib/problem-interview/types";
import { asProblemSessionSnapshot } from "@/lib/problem-interview/session-state";
import type { InteractionLog, InteractionEvent } from "@/types";

import { runEvaluation } from "./evaluation";
import { validateOutcome } from "./outcome";
import { retimeOutcomeQuotes, studentTurnTexts } from "./quote-timecodes";
import { getEngineType } from "./registry";
import { vocalMetricsForEvaluator } from "./vocal-evidence";
import { resolveSessionConfig } from "./resolve";
import type {
  SupplementaryAnalysisInput,
  EvaluatorImage,
  InstanceConfig,
  ResolvedSessionConfig,
} from "./types";

const MAX_ERROR_MESSAGE_LENGTH = 500;

function truncateErrorMessage(message: string): string {
  return message.length > MAX_ERROR_MESSAGE_LENGTH
    ? `${message.slice(0, MAX_ERROR_MESSAGE_LENGTH - 1)}…`
    : message;
}

// ---------------------------------------------------------------------------
// Scenario transcript helpers — moved from lib/scenario/evaluation-runner.ts
// verbatim in behavior. Do not "improve".
// ---------------------------------------------------------------------------

function elapsedStamp(timestamp: number, startedAt: number): string {
  const elapsed = Math.max(0, Math.round((timestamp - startedAt) / 1000));
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function buildTranscriptFromRoleInteractions(log: InteractionLog): string {
  const lines: string[] = [];

  const roles = Object.values(log.roleInteractions ?? {}).sort(
    (a, b) => a.enteredAt - b.enteredAt,
  );

  for (const role of roles) {
    const messages = role.messages ?? [];
    if (messages.length === 0) continue;

    const roleName = role.roleName || role.roleId || "Unknown";
    lines.push(`\n--- Conversation with: ${roleName} ---`);

    for (const message of [...messages].sort(
      (a, b) => a.timestamp - b.timestamp,
    )) {
      const time = elapsedStamp(message.timestamp, log.startedAt);
      const speaker =
        message.role === "user"
          ? `Student → ${roleName}`
          : `${roleName} → Student`;
      lines.push(`[${time}] ${speaker}: ${message.content}`);
    }
  }

  return lines.join("\n");
}

function buildTranscriptFromEvents(log: InteractionLog): string {
  const events = [...log.events].sort(
    (a: InteractionEvent, b: InteractionEvent) => a.timestamp - b.timestamp,
  );

  const lines: string[] = [];
  let currentRole: string | null = null;

  for (const event of events) {
    const time = elapsedStamp(event.timestamp, log.startedAt);

    switch (event.type) {
      case "start_session":
        lines.push(`[${time}] Session started`);
        break;
      case "enter_role":
        currentRole = event.roleName || event.roleId || "Unknown";
        lines.push(
          `\n[${time}] Student entered conversation with: ${currentRole}`,
        );
        break;
      case "exit_role":
        lines.push(
          `[${time}] Student left conversation with: ${event.roleName || currentRole}`,
        );
        currentRole = null;
        break;
      case "send_message":
        lines.push(
          `[${time}] Student → ${currentRole || "Unknown"}: ${event.messageContent}`,
        );
        break;
      case "receive_message":
        lines.push(
          `[${time}] ${currentRole || "Unknown"} → Student: ${event.messageContent}`,
        );
        break;
      case "end_session":
        lines.push(`\n[${time}] Session ended`);
        break;
    }
  }

  return lines.join("\n");
}

/** Prefers roleInteractions; falls back to events only when no role has messages. */
function buildScenarioTranscript(log: InteractionLog): string {
  const fromRoles = buildTranscriptFromRoleInteractions(log);
  if (fromRoles.trim()) return fromRoles;
  return buildTranscriptFromEvents(log);
}

// ---------------------------------------------------------------------------
// Config resolution from a stored InteractionReport row
// ---------------------------------------------------------------------------

function instanceFromScenarioSnapshot(
  snapshot: ScenarioInputSnapshot,
): InstanceConfig {
  const avatars: Array<{ name: string; role: string; additionalInfo?: string }> =
    [];
  for (const entry of snapshot.avatars) {
    if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      avatars.push({
        name: typeof rec.name === "string" ? rec.name : "",
        role: typeof rec.role === "string" ? rec.role : "",
        ...(typeof rec.additionalInfo === "string"
          ? { additionalInfo: rec.additionalInfo }
          : {}),
      });
    }
  }
  return {
    kind: "case-study",
    caseId: snapshot.caseId,
    caseName: snapshot.caseName,
    background: snapshot.background,
    avatars,
    criteria: snapshot.criteria,
  };
}

/**
 * Pitch instances are reconstructible from the input snapshot. Elevator is
 * fully self-contained; deck reloads `slideTexts` from private deck storage
 * (texts are not duplicated into the snapshot).
 *
 * Exported for `scripts/verify-deck-family-plumbing.ts`, which passes a
 * fixture `manifestLoader` so the proof needs no S3/network access. The
 * real evaluation path always uses the default (`loadDeckManifest`).
 */
export async function instanceFromPitchSnapshot(
  snapshot: PitchInputSnapshot,
  userId: string,
  typeSlug: string,
  manifestLoader: typeof loadDeckManifest = loadDeckManifest,
): Promise<InstanceConfig | null> {
  if (snapshot.pitchKind === "elevator") {
    if (
      typeof snapshot.pitchSubject !== "string" ||
      !snapshot.listenerKnowledge
    ) {
      return null;
    }
    return {
      kind: "pitch-elevator",
      pitchSubject: snapshot.pitchSubject,
      listenerKnowledge: snapshot.listenerKnowledge,
      // Grade against the person this student actually spoke to.
      ...(snapshot.listenerPersona
        ? { listenerPersonaId: snapshot.listenerPersona }
        : {}),
    };
  }

  if (snapshot.pitchKind !== "deck") return null;

  // Phase 19: all five deck modes share pitchKind "deck". The negotiation
  // fields (askPriceUsd/askEquityPct) are no longer a hard precondition —
  // requiring them here made every non-investor deck session unevaluable.
  // Only deckId and a usable slideCount are required to reconstruct.
  if (
    typeof snapshot.deckId !== "string" ||
    !snapshot.deckId ||
    typeof snapshot.slideCount !== "number" ||
    !Number.isFinite(snapshot.slideCount) ||
    snapshot.slideCount <= 0
  ) {
    return null;
  }

  const manifest = await manifestLoader(userId, snapshot.deckId);
  const slideTexts =
    manifest?.slides.map((slide) =>
      typeof slide.text === "string" ? slide.text : "",
    ) ?? Array.from({ length: Math.trunc(snapshot.slideCount) }, () => "");

  const hasAsk =
    typeof snapshot.askPriceUsd === "number" &&
    Number.isFinite(snapshot.askPriceUsd);
  const hasEquity =
    typeof snapshot.askEquityPct === "number" &&
    Number.isFinite(snapshot.askEquityPct);

  const negotiates = deckModeNegotiates(typeSlug);
  const fairValueBand = negotiates
    ? snapshot.fairValueBand ??
      resolveDeckFairValueBand(typeSlug, { slideCount: snapshot.slideCount })
    : undefined;

  return {
    kind: "pitch-deck",
    deckId: snapshot.deckId,
    slideCount: Math.trunc(snapshot.slideCount),
    slideTexts,
    ...(hasAsk ? { askPriceUsd: snapshot.askPriceUsd as number } : {}),
    ...(hasEquity ? { askEquityPct: snapshot.askEquityPct as number } : {}),
    ...(fairValueBand ? { fairValueBand } : {}),
    proposedSeconds:
      typeof snapshot.budgetSeconds === "number" &&
      Number.isFinite(snapshot.budgetSeconds) &&
      snapshot.budgetSeconds > 0
        ? Math.trunc(snapshot.budgetSeconds)
        : DECK_ENVELOPE_SECONDS[0],
    modeInputs: snapshot.deckModeInputs ?? undefined,
  };
}

/**
 * Difficult-conversation input snapshots deliberately omit `hiddenPosition`
 * (privacy boundary). Re-resolve the live record/seed so the evaluator still
 * gets the authored block; overlay the session's chosen difficulty/avatar.
 */
async function instanceFromDifficultConversationSnapshot(
  snapshot: DifficultConversationInputSnapshot,
): Promise<InstanceConfig | null> {
  const resolved = await resolveDifficultConversationInstance(
    snapshot.conversationId,
  );
  if (!resolved) return null;
  return {
    ...resolved,
    difficulty: snapshot.difficulty,
    avatarId: snapshot.avatarId || resolved.avatarId,
  };
}

// Exported for scripts/regrade-report.ts, which re-runs the evaluator without persisting.
export async function resolveConfigForReport(
  typeSlug: string,
  snapshot: InputSnapshot | null,
  userId: string,
): Promise<
  | { ok: true; config: ResolvedSessionConfig }
  | { ok: false; reason: string }
> {
  if (snapshot?.kind === "scenario") {
    return resolveSessionConfig(typeSlug, {
      instance: instanceFromScenarioSnapshot(snapshot),
    });
  }

  if (snapshot?.kind === "difficult-conversation") {
    const instance = await instanceFromDifficultConversationSnapshot(snapshot);
    if (!instance) {
      return {
        ok: false,
        reason: `difficult-conversation instance "${snapshot.conversationId}" could not be resolved for evaluation`,
      };
    }
    return resolveSessionConfig(typeSlug, { instance });
  }

  if (snapshot?.kind === "pitch") {
    const instance = await instanceFromPitchSnapshot(
      snapshot,
      userId,
      typeSlug,
    );
    if (!instance) {
      return {
        ok: false,
        reason:
          snapshot.pitchKind === "deck"
            ? "pitch-deck instance could not be reconstructed for evaluation"
            : "pitch-elevator instance could not be reconstructed for evaluation",
      };
    }
    return resolveSessionConfig(typeSlug, { instance });
  }

  // Interview presets / networking defaults (and rows with no snapshot yet)
  // resolve off the type alone. Grading inputs are overlaid from the snapshot
  // into evaluationContext below — resolveSessionConfig's customization input
  // speaks picker slugs, not the already-resolved display values the snapshot
  // stores.
  return resolveSessionConfig(typeSlug, {});
}

export function buildEvaluationContextForReport(
  config: ResolvedSessionConfig,
  snapshot: InputSnapshot | null,
  termination?: {
    reason: string | null;
    atSeconds: number | null;
  },
  outcome?: unknown,
  technicalEvidence?: unknown,
  technicalHints: TechnicalHintEvidence[] = [],
): Record<string, unknown> {
  const type = getEngineType(config.typeSlug);
  if (!type) {
    return { kind: "unknown" };
  }

  const base = type.prompts.buildEvaluationContext(config);

  // Private candidate-authored source may reach only the evaluator context.
  // It is validated again on read and is never part of ReportDTO.
  if (snapshot?.kind === "technical-coding") {
    const evidence = asTechnicalEvidence(technicalEvidence);
    return {
      ...base,
      technicalEvidence: evidence,
      finalSource: evidence?.finalSource ?? null,
      // The current sandbox deliberately executes nothing. Correctness must
      // remain unavailable rather than be inferred from source or dialogue.
      finalExecution: null,
      // Rendered by buildTechnicalCodingUserMessage (G1): the learner-visible
      // problem from the snapshot, the language, and the issued hints. The
      // reference solution and hidden tests never enter the context.
      assignment: snapshot.assignment,
      language: snapshot.language,
      hints: technicalHints,
      omittedVisibleTurns: evidence?.omittedVisibleTurns ?? 0,
    };
  }

  if (snapshot?.kind === "interview") {
    const presetCustomization = config.customization;
    // Problem interviews: the pinned question's private material (facts, key
    // insights, strong-answer notes, framework criteria) and the server's
    // nudge / exhibit record, appended to the evaluator's user message.
    const problem = type.problemInterview
      ? asProblemSessionSnapshot(snapshot.problem)
      : null;
    const problemBrief = problem
      ? buildProblemEvaluatorBrief({
          questionId: problem.questionId,
          frameworkKey: problem.frameworkKey,
          question: findProblemQuestion(config.typeSlug, problem.questionId),
          publicTitle: problem.question.title,
          publicPrompt: problem.question.prompt,
          framework:
            type.problemInterview!.frameworks.find(
              (framework) => framework.key === problem.frameworkKey,
            ) ?? null,
          events: problem.events,
        })
      : null;
    return {
      kind: "interview",
      ...(problemBrief ? { problemBrief } : {}),
      resumeText: snapshot.resumeText ?? "",
      // The posting the live interviewer was given. Without it the grader
      // judged "fit for the role" against the preset's generic role title.
      jobDescriptionText: snapshot.jobDescriptionText ?? "",
      customization: {
        industry:
          snapshot.industry ?? presetCustomization?.industry ?? "",
        roleTitle:
          snapshot.roleTitle ?? presetCustomization?.roleTitle ?? "",
        difficulty:
          snapshot.difficulty ?? presetCustomization?.difficulty ?? "",
        targetMinutes:
          snapshot.targetMinutes ??
          presetCustomization?.targetMinutes ??
          0,
        targetQuestionCount:
          snapshot.targetQuestionCount ??
          presetCustomization?.targetQuestionCount ??
          0,
        interviewerPersona:
          snapshot.interviewerPersona ??
          presetCustomization?.interviewerPersona ??
          "",
      },
    };
  }

  // Finish owns termination and signed decline evidence. Supply pitch graders
  // only the narrowed server-owned episode slice, never arbitrary outcome JSON.
  if (
    (base.kind === "pitch-elevator" || base.kind === "pitch-deck") &&
    termination &&
    typeof base === "object"
  ) {
    const outcomeRecord =
      outcome && typeof outcome === "object" && !Array.isArray(outcome)
        ? (outcome as Record<string, unknown>)
        : null;
    return {
      ...base,
      terminationReason: termination.reason,
      terminationAtSeconds: termination.atSeconds,
      disengagementDecline: asDisengagementDeclineRecord(outcomeRecord?.disengagementDecline),
    };
  }

  // DC builder leaves termination null; fill from report columns (finish owns them).
  if (
    base.kind === "difficult-conversation" &&
    termination &&
    typeof base === "object"
  ) {
    return {
      ...base,
      terminationReason: termination.reason,
      terminationAtSeconds: termination.atSeconds,
    };
  }

  return base;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function persistFailure(
  reportId: string,
  reason: string,
  model?: string,
): Promise<void> {
  await prisma.interactionReport.update({
    where: { id: reportId },
    data: {
      status: "FAILED",
      failureReason: reason,
      evalModel: model,
      completedAt: new Date(),
    },
  });
}

/**
 * Load the stored transcript, run the evaluator, and persist the outcome.
 *
 * Signature is `{ reportId }` — ownership checks belong on the route that
 * schedules this (plan 13-07/13-08). Never throws.
 */
export async function runAndPersistEvaluation({
  reportId,
}: {
  reportId: string;
}): Promise<void> {
  console.info("Engine evaluation starting", { reportId });

  try {
    const report = await prisma.interactionReport.findUnique({
      where: { id: reportId },
    });

    if (!report) {
      console.warn("Engine evaluation: report not found, skipping", {
        reportId,
      });
      return;
    }

    // Reentrancy-safe: flip PENDING before any LLM call (scenario runner
    // pattern; interview RETRY route already does this too).
    await prisma.interactionReport.update({
      where: { id: reportId },
      data: { status: "PENDING" },
    });

    const snapshot = asInputSnapshot(report.inputSnapshot);
    const resolved = await resolveConfigForReport(
      report.typeSlug,
      snapshot,
      report.userId,
    );
    if (!resolved.ok) {
      await persistFailure(reportId, resolved.reason);
      console.error("Engine evaluation failed: config resolution", {
        reportId,
        status: "FAILED",
        reason: resolved.reason,
      });
      return;
    }

    // ----- Transcript derivation (both legacy paths) -----
    let transcript = "";
    let turnCountUpdate: number | undefined;
    let transcriptTurns: SupplementaryAnalysisInput["turns"] | null = null;
    let transcriptStartedAt = 0;
    let interviewTranscriptForVocal: InterviewTranscript | null = null;

    if (report.transcriptKey) {
      const interviewTranscript = await s3Storage.getInterviewTranscript(
        report.userId,
        reportId,
      );
      if (!interviewTranscript) {
        await persistFailure(
          reportId,
          "Transcript could not be read from storage.",
        );
        console.error("Engine evaluation failed: missing interview transcript", {
          reportId,
          status: "FAILED",
        });
        return;
      }
      transcript = formatTranscriptForEvaluator(interviewTranscript);
      transcriptTurns = interviewTranscript.turns;
      transcriptStartedAt = interviewTranscript.startedAt;
      interviewTranscriptForVocal = interviewTranscript;
    } else if (report.interactionLogId && report.studentEmail) {
      const caseId =
        snapshot?.kind === "scenario" ? snapshot.caseId : null;
      if (!caseId) {
        await persistFailure(
          reportId,
          "No transcript was recorded for this run.",
        );
        console.error(
          "Engine evaluation failed: missing caseId for interaction log",
          { reportId, status: "FAILED" },
        );
        return;
      }

      const log = await s3Storage.getInteractionLog(
        report.studentEmail,
        caseId,
        report.interactionLogId,
      );
      if (!log) {
        await persistFailure(
          reportId,
          "No transcript was recorded for this run.",
        );
        console.error("Engine evaluation failed: missing interaction log", {
          reportId,
          status: "FAILED",
        });
        return;
      }

      transcript = buildScenarioTranscript(log);
      if (!transcript.trim()) {
        await persistFailure(
          reportId,
          "No transcript was recorded for this run.",
        );
        console.error("Engine evaluation failed: empty transcript", {
          reportId,
          status: "FAILED",
        });
        return;
      }
      turnCountUpdate = log.totalMessages;
    } else {
      await persistFailure(
        reportId,
        "No transcript was recorded for this run.",
      );
      console.error("Engine evaluation failed: missing transcript pointer", {
        reportId,
        status: "FAILED",
      });
      return;
    }

    if (turnCountUpdate !== undefined) {
      await prisma.interactionReport.update({
        where: { id: reportId },
        data: { turnCount: turnCountUpdate },
      });
    }

    // ----- Metrics: unconditional four-state resolution (REQ-72) -----
    const visual = asVisualMetrics(report.visualMetrics);
    const vocal = asVocalMetrics(report.vocalMetrics);
    const cameraMode = (report.cameraMode as CameraMode | null) ?? "OFF";
    const visualOutcome = resolveVisualOutcome(cameraMode, visual);
    const vocalOutcome = resolveVocalOutcome(vocal);

    // Technical coding: the hints actually issued, located in the transcript.
    const technicalHints =
      snapshot?.kind === "technical-coding"
        ? locateHintTurns(
            await prisma.technicalInterviewHint.findMany({
              where: { reportId },
              select: { tier: true, hintText: true, issuedAt: true },
              orderBy: { issuedAt: "asc" },
            }),
            asTechnicalEvidence(report.technicalEvidence)?.visibleTurns ?? [],
            report.startedAt.getTime(),
          )
        : [];

    const evaluationContext = buildEvaluationContextForReport(
      resolved.config,
      snapshot,
      {
        reason: report.terminationReason,
        atSeconds: report.terminationAtSeconds,
      },
      report.outcome,
      report.technicalEvidence,
      technicalHints,
    );

    // Type-declared images (looked up via the type record — ResolvedSessionConfig
    // does not carry prompts; same adaptation as 13-05). Image-fetch failure
    // degrades to text-only evaluation; never fails the whole report.
    const typeRecord = getEngineType(resolved.config.typeSlug);

    // Type-declared supplementary analysis (engine-owned structured result).
    // Runs before the rubric evaluator so its note can ground the narrative.
    // Failure degrades to "no analysis"; it never fails the report.
    let supplementary: { key: string; value: unknown } | null = null;
    if (typeRecord?.supplementaryAnalysis && transcriptTurns) {
      try {
        const produced = await typeRecord.supplementaryAnalysis.run({
          config: resolved.config,
          turns: transcriptTurns,
          startedAt: transcriptStartedAt,
        });
        if (produced) {
          supplementary = {
            key: typeRecord.supplementaryAnalysis.outcomeKey,
            value: produced.outcomeValue,
          };
          if (produced.evaluatorNote) {
            const prior =
              typeof evaluationContext.evaluatorBrief === "string"
                ? evaluationContext.evaluatorBrief
                : "";
            evaluationContext.evaluatorBrief = `${prior}\n\nBehavior coding:\n${produced.evaluatorNote}`.trim();
          }
        }
      } catch (analysisError) {
        console.warn("Engine evaluation: supplementaryAnalysis failed; continuing without it", {
          reportId,
          error: analysisError instanceof Error ? analysisError.message : String(analysisError),
        });
      }
    }
    let images: EvaluatorImage[] | undefined;
    if (typeRecord?.prompts.buildEvaluationImages) {
      try {
        images = await typeRecord.prompts.buildEvaluationImages({
          config: resolved.config,
        });
      } catch (imageError) {
        const imageMessage =
          imageError instanceof Error
            ? imageError.message
            : String(imageError);
        console.warn(
          "Engine evaluation: buildEvaluationImages failed; degrading to text-only",
          { reportId, error: imageMessage },
        );
        images = undefined;
      }
    }

    const outcome = await runEvaluation({
      config: resolved.config,
      transcript,
      evaluationContext,
      metricsOutcome: {
        visualMetrics: visualOutcome.scored ? visual : null,
        vocalMetrics:
          vocalOutcome.scored && vocal
            ? vocalMetricsForEvaluator(vocal, interviewTranscriptForVocal)
            : null,
      },
      images,
    });

    if (outcome.ok) {
      // REQ-48: legacy row (cameraMode === null) keeps both reason columns null.
      const visualUnscoredReason =
        report.cameraMode === null ? null : visualOutcome.reason;
      const vocalUnscoredReason =
        report.cameraMode === null ? null : vocalOutcome.reason;

      // Validate the evaluator-produced outcome through the ONE validator.
      // Invalid → persist null (13-07: never half-written). Do not overwrite a
      // non-null outcome the finish route already set unless the evaluator
      // produced one.
      // Problem interviews: pin questionId/frameworkKey to the snapshot and
      // reconcile step results with the server's nudge record before the one
      // validator runs (evidence at/after a nudge can never stay "hit").
      const problemSnapshot =
        typeRecord?.problemInterview && snapshot?.kind === "interview"
          ? asProblemSessionSnapshot(snapshot.problem)
          : null;
      // Quote timecodes come from the student turn each quote was found in,
      // not the model's own [m:ss] arithmetic (see ./quote-timecodes). Runs
      // BEFORE finalizeProblemOutcome so the hit/prompted reconciliation
      // compares nudges against the real time of the evidence.
      const retimedOutcome = transcriptTurns
        ? retimeOutcomeQuotes(
            outcome.producedOutcome,
            studentTurnTexts(transcriptTurns, transcriptStartedAt),
          )
        : outcome.producedOutcome;
      // Technical coding: keep only the framework's steps, in order, and run
      // the no-execution guard over each coaching note.
      const codingOutcome =
        snapshot?.kind === "technical-coding"
          ? finalizeCodingStepsOutcome(retimedOutcome)
          : retimedOutcome;
      const produced = problemSnapshot
        ? finalizeProblemOutcome(
            retimedOutcome,
            problemSnapshot,
            typeRecord?.problemInterview?.frameworks.find(
              (f) => f.key === problemSnapshot.frameworkKey,
            ) ?? null,
          )
        : codingOutcome;
      const storedOutcome =
        report.outcome && typeof report.outcome === "object" && !Array.isArray(report.outcome)
          ? (report.outcome as Record<string, unknown>)
          : null;
      const storedDecline = asDisengagementDeclineRecord(storedOutcome?.disengagementDecline);
      let outcomeToPersist: Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined;
      let validatedOutcome: Record<string, unknown> | null = null;

      if (produced !== null) {
        const validated = validateOutcome(resolved.config.outcome, produced);
        if (validated.ok) {
          validatedOutcome = {
            ...validated.outcome,
            ...(storedDecline ? { disengagementDecline: storedDecline } : {}),
          };
          outcomeToPersist = validatedOutcome as unknown as Prisma.InputJsonValue;
        } else {
          console.warn(
            "Engine evaluation: produced outcome failed validateOutcome; preserving engine-owned decline evidence",
            { reportId, errors: validated.errors },
          );
          outcomeToPersist = storedDecline
            ? ({ disengagementDecline: storedDecline } as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull;
        }
      } else if (report.outcome == null) {
        // Evaluator produced nothing and finish left nothing — leave as-is
        // (undefined skips the column update).
        outcomeToPersist = undefined;
      }

      if (supplementary) {
        const base =
          validatedOutcome ??
          (outcomeToPersist && outcomeToPersist !== Prisma.JsonNull
            ? (outcomeToPersist as Record<string, unknown>)
            : storedOutcome ?? {});
        validatedOutcome = { ...base, [supplementary.key]: supplementary.value };
        outcomeToPersist = validatedOutcome as unknown as Prisma.InputJsonValue;
      }

      // Type-declared score cap (e.g. early-end discovery_tailoring ceiling).
      // Looked up on the type record — never via typeSlug branching.
      const scoresForPost = outcome.result.scores;
      const postProcessedScores = typeRecord?.postProcessScores
        ? typeRecord.postProcessScores(scoresForPost, {
            terminationReason: report.terminationReason,
            outcome: validatedOutcome,
          })
        : scoresForPost;
      // This cannot be left to a prompt: no managed deterministic executor is
      // configured, so the report may not claim a correctness score. Decided
      // 2026-11-15 (docs/technical-coding/grading-probe.md, "After"): keep it
      // null ("not run") rather than store a reading-based estimate under a
      // name that promises an executed result; the reading lands in
      // coding_quality and the feedback instead.
      const codingScores = snapshot?.kind === "technical-coding"
        ? { ...postProcessedScores, coding_correctness: null }
        : postProcessedScores;
      // THE ONE DELIBERATE EXCEPTION to lib/report/dto.ts's "the outcome never
      // writes a score" rule. For problem interviews, process_rigor is DEFINED
      // by the step results (PROCESS_RIGOR_SCORING_GUIDE), and the evaluator
      // demonstrably disagrees with its own steps (PM validity study), so the
      // stored score is derived from the reconciled, validated steps. When
      // the steps do not parse, the model's own value stands.
      const problemSteps = problemSnapshot
        ? asProcessStepResults(validatedOutcome?.processSteps)
        : null;
      const derivedRigor = problemSteps ? deriveProcessRigorScore(problemSteps) : null;
      const finalScores =
        derivedRigor !== null
          ? { ...codingScores, process_rigor: derivedRigor }
          : codingScores;

      await prisma.interactionReport.update({
        where: { id: reportId },
        data: {
          status: "READY",
          scores: finalScores as unknown as Prisma.InputJsonValue,
          reportMarkdown: outcome.result.reportMarkdown,
          reportStructured: outcome.result
            .reportStructured as unknown as Prisma.InputJsonValue,
          failureReason: null,
          evalModel: outcome.model,
          completedAt: new Date(),
          visualUnscoredReason,
          vocalUnscoredReason,
          ...(outcomeToPersist !== undefined
            ? { outcome: outcomeToPersist }
            : {}),
        },
      });
      console.info("Engine evaluation completed", {
        reportId,
        status: "READY",
        typeSlug: report.typeSlug,
        cameraMode: report.cameraMode,
        visualUnscoredReason,
        vocalUnscoredReason,
        outcomePersisted:
          outcomeToPersist === undefined
            ? "unchanged"
            : outcomeToPersist === Prisma.JsonNull
              ? "null"
              : "validated",
      });

      // Phase 21 / REQ-107: a completed session must move mastery by itself. This is
      // the only moment a report has final scores, so it is the only correct hook.
      // AWAITED, not waitUntil: this function already runs inside a waitUntil, and
      // nesting one would let the lambda freeze mid-write.
      // WRAPPED: a mastery failure must never turn a successful report into a failed
      // one. The student's report is the product; mastery is derived from it.
      try {
        const ingested = await recordLiveSessionContributions({ reportId });
        console.info("Mastery live ingestion", { reportId, ...ingested });
      } catch (masteryError) {
        console.error("Mastery live ingestion failed", { reportId, error: masteryError });
      }
      return;
    }

    await persistFailure(reportId, outcome.reason, outcome.model);
    console.error("Engine evaluation failed", {
      reportId,
      status: "FAILED",
      typeSlug: report.typeSlug,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    try {
      await persistFailure(reportId, truncateErrorMessage(message));
    } catch (secondaryError) {
      console.error(
        "Engine evaluation: secondary failure writing FAILED status",
        {
          reportId,
          error:
            secondaryError instanceof Error
              ? secondaryError.message
              : String(secondaryError),
        },
      );
    }
    console.error("Engine evaluation threw unexpectedly", {
      reportId,
      status: "FAILED",
      error: message,
    });
  }
}
