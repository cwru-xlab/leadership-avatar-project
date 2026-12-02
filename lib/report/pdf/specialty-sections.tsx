import type { ReactNode } from "react";
import { Text, View } from "@react-pdf/renderer";

import type { ReportDTO } from "@/lib/report/dto";
import { asConversationOutcome } from "@/lib/report/dto";
import { formatAskOutcome, asNetworkingOutcome } from "@/components/practice/panels/NetworkingOutcomePanel";
import { OUTCOME_NOT_A_SCORE_CAPTION } from "@/components/practice/report/ConversationOutcomePanel";
import { getDeckMode, type DeckModeInputs } from "@/lib/pitch/deck-modes";
import { resolveElevatorListener } from "@/lib/pitch/elevator-personas";
import { asPersonaAnalysis, CODE_LABELS, frameworkFor } from "@/lib/questioned-persona/report";
import { buildProcessStepViews } from "@/lib/problem-interview/outcome";
import { asProblemSessionSnapshot, toPublicFramework } from "@/lib/problem-interview/session-state";
import {
  CONVERSATION_STEPS_OUTCOME_KEY,
  COURAGEOUS_CONVERSATION_FRAMEWORK,
} from "@/lib/difficult-conversation/framework";
import {
  CODING_STEPS_OUTCOME_KEY,
  TECHNICAL_CODING_FRAMEWORK,
} from "@/lib/technical-interview/process-framework";
import { TECHNICAL_CODING_LANGUAGE_LABEL } from "@/lib/technical-interview/types";

import { specialtyPdfStyles as styles } from "./styles";

const STATUS_LABELS: Record<string, string> = {
  hit: "Hit",
  prompted: "Prompted",
  partly: "Partly",
  missed: "Missed",
  not_applicable: "Not reached",
};

const OBJECTIVE_LABELS: Record<string, string> = {
  met: "Objective: met",
  partially_met: "Objective: partially met",
  not_met: "Objective: not met",
  avatar_ended: "Objective: the character ended the conversation",
};

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function clock(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  const rounded = Math.max(0, Math.round(seconds));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section} wrap>
      <Text style={styles.title}>{title}</Text>
      {children}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

/** A typed, linear PDF rendering of a public process framework and results. */
function ProcessChecklist({
  title,
  framework,
  results,
}: {
  title: string;
  framework: Parameters<typeof buildProcessStepViews>[0];
  results: unknown;
}) {
  const steps = buildProcessStepViews(framework, results);
  if (!steps.length) return null;

  return (
    <Section title={title}>
      <Text style={styles.subtitle}>Graded against {framework.label || "the session framework"}.</Text>
      {steps.map((step, index) => (
        <View key={step.key} style={styles.card} wrap={false}>
          <Text style={styles.body}>
            {index + 1}. {step.label} · {step.result ? STATUS_LABELS[step.result.status] : "Not graded"}
            {step.result ? (clock(step.result.timecodeSeconds) ? ` · ${clock(step.result.timecodeSeconds)}` : "") : ""}
          </Text>
          {step.result?.evidenceQuote ? <Text style={styles.quote}>“{step.result.evidenceQuote}”</Text> : null}
          {step.result?.note ? <Text style={[styles.body, { marginTop: 5 }]}>{step.result.note}</Text> : null}
        </View>
      ))}
    </Section>
  );
}

/** Problem interview prompt and process only; exhibits are intentionally omitted. */
export function ProblemInterviewPdfSection({ report }: { report: ReportDTO }) {
  const problem = report.input?.kind === "interview" ? asProblemSessionSnapshot(report.input.problem) : null;
  if (!problem) return null;
  return (
    <>
      <Section title="The problem">
        <View style={styles.card}>
          <Text style={styles.body}>{problem.question.title}</Text>
          <Text style={[styles.muted, { marginTop: 3 }]}>{[problem.question.family, problem.question.difficulty].filter(Boolean).join(" · ")}</Text>
          <Text style={[styles.body, { marginTop: 7 }]}>{problem.question.prompt}</Text>
        </View>
      </Section>
      <ProcessChecklist title="Process steps" framework={problem.framework} results={report.outcome?.processSteps} />
    </>
  );
}

/** Difficult-conversation outcome and public five-move checklist. */
export function DifficultConversationPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "difficult-conversation") return null;
  const outcome = asConversationOutcome(report.outcome);
  return (
    <>
      {outcome?.objectiveStatus ? (
        <Section title="Outcome record">
          <View style={styles.card}>
            <Text style={styles.body}>{OBJECTIVE_LABELS[outcome.objectiveStatus]}</Text>
            {outcome.objectiveNote ? <Text style={[styles.body, { marginTop: 5 }]}>{outcome.objectiveNote}</Text> : null}
            <Text style={styles.outcomeCaption}>{OUTCOME_NOT_A_SCORE_CAPTION}</Text>
          </View>
        </Section>
      ) : null}
      <ProcessChecklist
        title="The five moves"
        framework={toPublicFramework(COURAGEOUS_CONVERSATION_FRAMEWORK)}
        results={report.outcome?.[CONVERSATION_STEPS_OUTCOME_KEY]}
      />
    </>
  );
}

/** Networking outcome follows the browser guard; the goal is report-visible but was never avatar-visible. */
export function NetworkingPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "networking") return null;
  const outcome = asNetworkingOutcome(report.outcome);
  if (!outcome) return null;
  return (
    <Section title="Outcome record">
      <View style={styles.card}>
        <Row label="Your goal" value={report.input.goal} />
        <Row label="Did you make the ask?" value={outcome.askMade ? "Yes" : "No"} />
        <Row label="How it landed" value={formatAskOutcome(outcome.askOutcome)} />
        <Row label="Common ground" value={outcome.commonGround ?? "None identified."} />
        <Text style={styles.outcomeCaption}>What happened, for the record. This is not part of your score.</Text>
      </View>
    </Section>
  );
}

/** Post-session elevator listener disclosure, matching the browser report's identity panel. */
export function ElevatorPitchPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "pitch" || report.input.pitchKind !== "elevator") return null;
  const listener = resolveElevatorListener(report.input.listenerPersona);
  return (
    <Section title="Your listener">
      <View style={styles.card}>
        <Row label="You pitched to" value={`${listener.name} · ${listener.role}`} />
        {listener.temperament ? <Row label="Temperament" value={listener.temperament} /> : null}
        {listener.interests.length ? <Row label="Interests" value={listener.interests.join("; ")} /> : null}
        {listener.priorities.length ? <Row label="Priorities" value={listener.priorities.join("; ")} /> : null}
      </View>
    </Section>
  );
}

function deckInputs(report: ReportDTO): DeckModeInputs | null {
  return report.input?.kind === "pitch" ? report.input.deckModeInputs ?? null : null;
}

/** Typed, display-only deck outcome records. No score computation or slide contents. */
export function DeckPitchPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "pitch" || report.input.pitchKind !== "deck") return null;
  const mode = getDeckMode(report.typeSlug);
  if (!mode || !mode.hasOutcomePanel || !report.outcome) return null;
  const outcome = report.outcome;
  const inputs = deckInputs(report);
  const rows: Array<{ label: string; value: string }> = [];
  if (mode.slug === "pitch-funding") {
    const requested = inputs?.mode === "pitch-funding" && Number.isFinite(inputs.requestedAmountUsd) ? `$${Math.round(inputs.requestedAmountUsd).toLocaleString("en-US")}` : null;
    const position = nonEmpty(outcome.fundingPosition);
    const rationale = nonEmpty(outcome.fundingRationale);
    if (requested) rows.push({ label: "You requested", value: requested });
    if (position) rows.push({ label: "Reviewer position", value: position.replace(/^./, (c) => c.toUpperCase()) });
    if (rationale) rows.push({ label: "Rationale", value: rationale });
  } else if (mode.slug === "pitch-product") {
    const position = nonEmpty(outcome.buyerPosition);
    const objection = nonEmpty(outcome.blockingObjection);
    if (position) rows.push({ label: "Buyer position", value: position.replace(/-/g, " ") });
    if (objection) rows.push({ label: "Blocking objection", value: objection });
  } else if (mode.slug === "pitch-talk") {
    const declared = inputs?.mode === "pitch-talk" ? nonEmpty(inputs.talkTakeaway) : null;
    const heard = nonEmpty(outcome.takeawayHeard);
    const matched = typeof outcome.matchedDeclaredTakeaway === "boolean" ? (outcome.matchedDeclaredTakeaway ? "Matched" : "Did not match") : null;
    if (declared) rows.push({ label: "You declared", value: declared });
    if (heard) rows.push({ label: "Audience heard", value: heard });
    if (matched) rows.push({ label: "Takeaway match", value: matched });
  }
  if (!rows.length) return null;
  return <Section title={`${mode.cardTitle} verdict`}><View style={styles.card}>{rows.map((row) => <Row key={row.label} {...row} />)}<Text style={styles.outcomeCaption}>{OUTCOME_NOT_A_SCORE_CAPTION}</Text></View></Section>;
}

/** Public coding assignment material available directly on the ReportDTO; never fetches solutions or evidence. */
export function TechnicalCodingPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "technical-coding") return null;
  const { assignment, language } = report.input;
  return (
    <>
      <Section title="The problem">
        <View style={styles.card}>
          <Row label="Language" value={TECHNICAL_CODING_LANGUAGE_LABEL[language]} />
          <Row label="Target complexity" value={assignment.expectedComplexity} />
          <Text style={styles.body}>{assignment.title}</Text>
          <Text style={[styles.body, { marginTop: 5 }]}>{assignment.statement}</Text>
          {assignment.constraints.map((constraint) => <Text key={constraint} style={[styles.listItem, { marginTop: 4 }]}>• {constraint}</Text>)}
        </View>
      </Section>
      {assignment.publicTests.length ? (
        <Section title="Visible tests">
          {assignment.publicTests.map((test) => <View key={test.id} style={styles.card}><Text style={styles.body}>{test.label}</Text><Text style={[styles.code, { marginTop: 4 }]}>Input: {JSON.stringify(test.input)}{"\n"}Expected: {JSON.stringify(test.expected)}</Text></View>)}
        </Section>
      ) : null}
      <ProcessChecklist title="Process steps" framework={toPublicFramework(TECHNICAL_CODING_FRAMEWORK)} results={report.outcome?.[CODING_STEPS_OUTCOME_KEY]} />
    </>
  );
}

/** Persona summaries omit utterance transcripts and retain only typed aggregate, checklist, fact, and cue views. */
export function PersonaModePdfSection({ report }: { report: ReportDTO }) {
  const analysis = asPersonaAnalysis(report.outcome);
  if (!analysis) return null;
  const framework = frameworkFor(analysis);
  const counts = Object.entries(analysis.counts).filter(([key, value]) => key in CODE_LABELS && typeof value === "number");
  return (
    <>
      {counts.length ? <Section title="Communication behavior counts"><View style={styles.card}>{counts.map(([key, value]) => <Row key={key} label={CODE_LABELS[key] ?? key} value={String(value)} />)}</View></Section> : null}
      <ProcessChecklist title={framework.label} framework={toPublicFramework(framework)} results={analysis.steps} />
      {(analysis.facts.length || analysis.cues.length) ? <Section title="What surfaced"><View style={styles.card}>{analysis.facts.map((fact) => <Text key={fact.id} style={styles.listItem}>• {fact.elicited ? "Drawn out" : "Not reached"}: {fact.label}</Text>)}{analysis.cues.map((cue) => <Text key={cue.id} style={styles.listItem}>• {cue.label}: {cue.status.replace(/_/g, " ")}</Text>)}</View></Section> : null}
    </>
  );
}

/** Compose every specialty section a future shared ReportDocument may place after common report content. */
export function SpecialtyReportPdfSections({ report }: { report: ReportDTO }) {
  return <>
    <ProblemInterviewPdfSection report={report} />
    <DifficultConversationPdfSection report={report} />
    <NetworkingPdfSection report={report} />
    <ElevatorPitchPdfSection report={report} />
    <DeckPitchPdfSection report={report} />
    <TechnicalCodingPdfSection report={report} />
    <PersonaModePdfSection report={report} />
  </>;
}
