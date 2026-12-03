/**
 * The question a STORED drill asks, resolved on read.
 *
 * WHY: drills stored before 2026-12-03 could ask the student to "answer that
 * same kind of question again" without naming it, or (AI-written) paraphrase
 * it. Their rows are never rewritten; the question is found again here, from
 * the plan's own sessions:
 *   1. the interviewer's line before the flagged answer (the transcript);
 *   2. the pinned question of a case interview (the report's snapshot, which
 *      survives a transcript that cannot be read);
 *   3. for an AI-written prompt, the question it clearly paraphrases.
 * When a "same kind of question" drill has none of these it shows the
 * hand-written prompt for the skill. Nothing is ever invented.
 *
 * A drill that already carries its question needs no transcript read.
 */
import type { CompetencyKey } from "../../mastery/competencies";
import { prisma } from "../../prisma";
import { typeLabelForReport } from "../../report/title";
import { asInputSnapshot } from "../../report/snapshot";
import { asProblemSessionSnapshot } from "../../problem-interview/session-state";
import { asStructuredReport } from "../../report/structured";
import { loadGenerationSources, type GenerationSources } from "../checks/sources";
import {
  buildDrillSessionContexts,
  missingQuestionFlag,
  parseQuestionScenario,
  questionForMoment,
  questionParaphrasedBy,
  questionScenario,
  sceneForStudent,
  sessionPractice,
  standardScenario,
  type DrillSessionContext,
  type QuestionScenario,
} from "./brief";
import type { VoiceDrillRow } from "./repository";
import type { DrillQuestion } from "./types";

/** One context per source session: type, role, industry, questions, case. */
export function drillSessionContexts(
  reports: ReadonlyArray<{ id: string; typeSlug: string; inputSnapshot: unknown }>,
  sources: Pick<GenerationSources, "transcriptsByReportId" | "selfNames">,
): DrillSessionContext[] {
  return buildDrillSessionContexts(
    reports.map((r) => {
      const snap = asInputSnapshot(r.inputSnapshot);
      const interview = snap && snap.kind === "interview" ? snap : null;
      return {
        id: r.id,
        typeName: typeLabelForReport(r.typeSlug),
        roleTitle: interview?.roleTitle ?? null,
        industry: interview?.industry ?? null,
        caseQuestion: asProblemSessionSnapshot(interview?.problem)?.question.prompt ?? null,
      };
    }),
    sources.transcriptsByReportId,
    sources.selfNames,
  );
}

export interface PresentedDrill {
  scenarioPrompt: string;
  question: DrillQuestion | null;
}

interface Recovered {
  scenario: QuestionScenario;
  reportId: string | null;
}

async function recover(
  userId: string,
  reportIds: string[],
  drill: VoiceDrillRow,
): Promise<Recovered | null> {
  const key = drill.competencyKey as CompetencyKey;
  const [sources, reports] = await Promise.all([
    loadGenerationSources(userId, reportIds),
    prisma.interactionReport.findMany({
      where: { id: { in: reportIds }, userId, status: "READY" },
      orderBy: { createdAt: "desc" },
      select: { id: true, typeSlug: true, inputSnapshot: true, reportStructured: true },
    }),
  ]);
  const sessions = drillSessionContexts(reports, sources);

  const stored = parseQuestionScenario(drill.scenarioPrompt);
  if (stored) {
    const from = sessions.find((s) => s.questions.includes(stored.question) || s.caseQuestion === stored.question);
    const inTranscript = [...sources.transcriptsByReportId].find(([, t]) =>
      t.turns.some((turn) => turn.role === "assistant" && turn.content.replace(/\s+/g, " ").includes(stored.question)),
    );
    return { scenario: stored, reportId: from?.reportId ?? inTranscript?.[0] ?? null };
  }

  const flag = missingQuestionFlag(drill.scenarioPrompt);
  if (flag !== null) {
    for (const moment of sources.momentsByCompetency.get(key) ?? []) {
      if (!moment.linkedGrowthAreaTitles.includes(flag)) continue;
      const asked = questionForMoment(moment, sessions, sources.selfNames);
      if (asked) return { scenario: { ...asked, flag, practice: null }, reportId: moment.reportId };
    }
    // The transcript is gone: the flagged report's own pinned question.
    for (const report of reports) {
      const caseQuestion = sessions.find((s) => s.reportId === report.id)?.caseQuestion;
      if (!caseQuestion) continue;
      if (!asStructuredReport(report.reportStructured)?.growth_areas.some((a) => a.title === flag)) continue;
      return { scenario: { question: caseQuestion, caseQuestion: null, flag, practice: null }, reportId: report.id };
    }
    return null;
  }

  if (drill.generationModel === "template") return null;
  const match = questionParaphrasedBy(drill.scenarioPrompt, sessions);
  return match
    ? {
        scenario: {
          question: match.question,
          caseQuestion: match.caseQuestion,
          flag: null,
          practice: sessionPractice(match.ctx),
        },
        reportId: match.ctx.reportId,
      }
    : null;
}

async function sourceLabel(userId: string, reportId: string | null): Promise<string | null> {
  if (!reportId) return null;
  const report = await prisma.interactionReport.findFirst({
    where: { id: reportId, userId },
    select: { typeSlug: true, createdAt: true },
  });
  if (!report) return null;
  const day = report.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  return `${typeLabelForReport(report.typeSlug)} · ${day}`;
}

/** Never throws for a missing source: the worst case is the stored wording. */
export async function presentDrill(args: {
  userId: string;
  reportIds: string[];
  drill: VoiceDrillRow;
}): Promise<PresentedDrill> {
  const { userId, drill } = args;
  const key = drill.competencyKey as CompetencyKey;
  const stored = parseQuestionScenario(drill.scenarioPrompt);

  let found: Recovered | null = stored ? { scenario: stored, reportId: drill.sourceReportId } : null;
  if (!found?.reportId && args.reportIds.length > 0) {
    try {
      found = (await recover(userId, args.reportIds, drill)) ?? found;
    } catch (error) {
      console.warn("presentDrill: question not recovered:", error instanceof Error ? error.name : "UnknownError");
    }
  }

  if (!found) {
    return {
      scenarioPrompt:
        missingQuestionFlag(drill.scenarioPrompt) !== null
          ? standardScenario(key)
          : sceneForStudent(drill.scenarioPrompt),
      question: null,
    };
  }
  return {
    scenarioPrompt: questionScenario(found.scenario, key),
    question: {
      text: found.scenario.question,
      caseText: found.scenario.caseQuestion,
      sourceLabel: await sourceLabel(userId, found.reportId),
    },
  };
}
