/**
 * Mode-specific PDF report sections — the export-safe static equivalent of
 * each `ReportChrome` family's browser panels.
 *
 * WHAT THIS MODULE MAY DO
 * - Build from `./primitives` ONLY. There is no second layout vocabulary and
 *   no `StyleSheet` here: a section that needs a new shape adds a primitive,
 *   it does not hand-roll one with hardcoded colours or an unembedded font.
 * - Read stored JSON ONLY through a validated reader (`asConversationOutcome`,
 *   `asDisengagementDeclineRecord`, `asPersonaAnalysis`,
 *   `asProblemSessionSnapshot`, `asNetworkingOutcome`, and the small local
 *   `as*Outcome` readers below). Walking an arbitrary object and printing
 *   whatever scalars fall out is the pattern this migration removed.
 * - Return nothing when there is nothing to say. No empty headings.
 *
 * WHAT IT MUST NEVER DO — these are privacy boundaries, not style notes:
 * - No Moments, no transcript, no student speech beyond an evaluator-selected
 *   evidence quote the browser report already shows.
 * - No private snapshot fields: `resumeText`, `jobDescriptionText`,
 *   `hiddenPosition` (never snapshotted), the persona card's hidden facts, or
 *   the scenario `background`/`criteria` text.
 * - No unrevealed problem-interview exhibits.
 * - No technical model solution, reference solution, hint ladder, hidden
 *   tests, or raw test fixtures. The public assignment's test *labels* are
 *   the most this prints.
 * - No `JSON.stringify` of stored data.
 *
 * ORDERING: `SpecialtyReportPdfLead` renders through the document's lead seam
 * (immediately under the cover, before the score cards) and carries only
 * things a student must not be able to miss — the practice-only persona
 * disclaimer and the named early-end outcome. Everything else is analysis and
 * rides the trailing seam via `SpecialtyReportPdfSections`.
 */

import type { ReactNode } from "react";
import React from "react";

import type { ReportDTO } from "@/lib/report/dto";
import {
  asConversationOutcome,
  asDisengagementDeclineRecord,
} from "@/lib/report/dto";
import {
  formatAskOutcome,
  asNetworkingOutcome,
} from "@/components/practice/panels/NetworkingOutcomePanel";
import { OUTCOME_NOT_A_SCORE_CAPTION } from "@/components/practice/report/ConversationOutcomePanel";
import {
  AVATAR_END_OUTCOME_NAMES,
  STILL_SCORED_LINE,
  STUDENT_CLOSED_LINE,
  STUDENT_LEFT_LINE,
} from "@/components/practice/report/ConversationEndBanner";
import {
  EARLY_END_LIMITED_EVIDENCE_LINE,
  EARLY_END_REASONS_FALLBACK,
  PITCH_EARLY_END_OUTCOME_NAMES,
} from "@/components/practice/report/PitchOutcomeBanner";
import { DISENGAGEMENT_CAUSE_LABELS } from "@/components/practice/report/DisengagementDeclinePanel";
import { formatTimecode } from "@/lib/metrics/bands";
import { getDeckMode, type DeckModeInputs } from "@/lib/pitch/deck-modes";
import { resolveElevatorListener } from "@/lib/pitch/elevator-personas";
import { disclaimerFor } from "@/lib/questioned-persona/copy";
import {
  asPersonaAnalysis,
  CODE_LABELS,
  frameworkFor,
} from "@/lib/questioned-persona/report";
import { buildProcessStepViews } from "@/lib/problem-interview/outcome";
import {
  asProblemSessionSnapshot,
  toPublicFramework,
} from "@/lib/problem-interview/session-state";
import {
  CONVERSATION_STEPS_OUTCOME_KEY,
  COURAGEOUS_CONVERSATION_FRAMEWORK,
} from "@/lib/difficult-conversation/framework";
import {
  CODING_STEPS_OUTCOME_KEY,
  TECHNICAL_CODING_FRAMEWORK,
} from "@/lib/technical-interview/process-framework";
import { TECHNICAL_CODING_LANGUAGE_LABEL } from "@/lib/technical-interview/types";

import {
  Bullet,
  Callout,
  Card,
  CardGrid,
  CardNote,
  cleanPdfText,
  LabeledRow,
  Paragraph,
  Section,
} from "./primitives";

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                              */
/* -------------------------------------------------------------------------- */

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

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? cleanPdfText(value.trim())
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  return value as Record<string, unknown>;
}

function clock(seconds: unknown): string | null {
  const value = finite(seconds);

  return value === null ? null : formatTimecode(Math.max(0, Math.round(value)));
}

function usd(amount: number): string {
  if (Math.abs(amount) >= 1_000_000) {
    const millions = amount / 1_000_000;

    return `$${millions % 1 === 0 ? millions.toFixed(0) : millions.toFixed(1)}M`;
  }
  if (Math.abs(amount) >= 1_000) {
    const thousands = amount / 1_000;

    return `$${thousands % 1 === 0 ? thousands.toFixed(0) : thousands.toFixed(1)}k`;
  }

  return `$${Math.round(amount).toLocaleString("en-US")}`;
}

function equity(pct: number): string {
  return `${pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(1)}%`;
}

function titleCase(value: string): string {
  return value.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** The "this is not a score" caption every outcome record carries. */
function NotAScore() {
  return <Paragraph tone="muted">{OUTCOME_NOT_A_SCORE_CAPTION}</Paragraph>;
}

function deckModeInputs(report: ReportDTO): DeckModeInputs | null {
  return report.input?.kind === "pitch"
    ? (report.input.deckModeInputs ?? null)
    : null;
}

/**
 * A public process framework and its graded results, as a linear list. Shared
 * by the problem interview, the five moves, the coding checklist and the
 * persona checklist — all four are the same data shape.
 */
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
      <Paragraph tone="muted">
        {`Graded against ${framework.label || "the session framework"}.`}
      </Paragraph>
      {steps.map((step, index) => {
        const status = step.result
          ? (STATUS_LABELS[step.result.status] ?? "Not graded")
          : "Not graded";
        const at = step.result ? clock(step.result.timecodeSeconds) : null;
        const quote = step.result ? text(step.result.evidenceQuote) : null;

        return (
          <Bullet
            key={step.key}
            detail={step.result ? text(step.result.note) : null}
            tail={quote ? `Evidence: "${quote}"` : null}
            title={`${index + 1}. ${step.label} · ${status}${at ? ` · ${at}` : ""}`}
          />
        );
      })}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Lead sections — must not be missable                                        */
/* -------------------------------------------------------------------------- */

/**
 * The practice-only persona disclaimer (clinical communication, motivational
 * interviewing, sales discovery).
 *
 * IN FLOW, AND FIRST. The browser keeps this out of a tab for the same reason
 * (`personaChrome`'s `extras.above`): behind one, a student could read the
 * whole report without ever seeing it. The persona card's hidden facts are
 * never snapshotted, so nothing here can leak them.
 */
export function PersonaDisclaimerPdfSection({ report }: { report: ReportDTO }) {
  const style =
    report.input?.kind === "difficult-conversation"
      ? (report.input.personaStyle ?? null)
      : null;

  if (!style) return null;

  return <Callout label="Practice only">{disclaimerFor(style)}</Callout>;
}

/** The named pitch early-end outcome. An avatar end is an outcome, not an error. */
export function PitchEarlyEndPdfSection({ report }: { report: ReportDTO }) {
  const reason = report.terminationReason;

  if (!reason || !(reason in PITCH_EARLY_END_OUTCOME_NAMES)) return null;
  const reasons = text(record(report.outcome)?.earlyEndReasons);
  const at = clock(report.terminationAtSeconds);

  return (
    <Section title="How it ended">
      <Paragraph tone="display">
        {PITCH_EARLY_END_OUTCOME_NAMES[reason]}
      </Paragraph>
      <Paragraph>{reasons ?? EARLY_END_REASONS_FALLBACK}</Paragraph>
      {at ? (
        <Paragraph tone="muted">{`Interest dropped around ${at}.`}</Paragraph>
      ) : null}
      <Paragraph tone="muted">{EARLY_END_LIMITED_EVIDENCE_LINE}</Paragraph>
    </Section>
  );
}

/** The named difficult-conversation end outcome, mirroring `ConversationEndBanner`. */
export function ConversationEndPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "difficult-conversation") return null;
  const reason = report.terminationReason;

  if (!reason) return null;

  if (reason in AVATAR_END_OUTCOME_NAMES) {
    const outcome = asConversationOutcome(report.outcome);
    const at =
      clock(outcome?.endTurnTimecodeSeconds) ??
      clock(report.terminationAtSeconds);

    return (
      <Section title="How it ended">
        <Paragraph tone="display">{AVATAR_END_OUTCOME_NAMES[reason]}</Paragraph>
        {outcome?.endTurnReasons ? (
          <Paragraph>{cleanPdfText(outcome.endTurnReasons)}</Paragraph>
        ) : null}
        {at ? (
          <Paragraph tone="muted">{`It turned around ${at}.`}</Paragraph>
        ) : null}
        <Paragraph>{STILL_SCORED_LINE}</Paragraph>
      </Section>
    );
  }
  if (reason === "student_closed_in_character" || reason === "student_left_session") {
    return (
      <Section title="How it ended">
        <Paragraph>
          {reason === "student_closed_in_character"
            ? STUDENT_CLOSED_LINE
            : STUDENT_LEFT_LINE}
        </Paragraph>
      </Section>
    );
  }

  return null;
}

/**
 * The engine's closed, observable disengagement causes on the session clock.
 * Deterministic detector output only — never avatar intent, never evaluator
 * prose.
 */
export function DisengagementDeclinePdfSection({
  report,
}: {
  report: ReportDTO;
}) {
  const decline = asDisengagementDeclineRecord(
    record(report.outcome)?.disengagementDecline,
  );

  if (!decline?.episodes.length) return null;

  return (
    <Section title="Observable signals before the conversation ended">
      <Paragraph tone="muted">
        These session-clock moments show the interaction signals that led to the
        early end. They describe what happened in the exchange, not the other
        person&apos;s private state.
      </Paragraph>
      {decline.episodes.map((episode, index) => (
        <LabeledRow
          key={`${episode.kind}-${episode.start_s}-${episode.end_s}-${index}`}
          label={`${formatTimecode(episode.start_s)}-${formatTimecode(episode.end_s)}`}
          value={`${episode.causes
            .map((cause) => DISENGAGEMENT_CAUSE_LABELS[cause])
            .filter(Boolean)
            .join("; ")}.`}
        />
      ))}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Scenario / case study                                                       */
/* -------------------------------------------------------------------------- */

type ScenarioCharacter = { name: string; role: string };

/**
 * The scenario cast, narrowed from the stored `avatars` array.
 *
 * `ScenarioInputSnapshot.avatars` is typed `unknown[]`, so this is a reader
 * rather than a cast — and it takes ONLY the display name and role. The
 * characters' own briefs are not export material.
 */
function scenarioCharacters(avatars: unknown[]): ScenarioCharacter[] {
  return avatars.flatMap((raw) => {
    const entry = record(raw);
    const name = entry ? text(entry.name) : null;

    if (!name) return [];

    return [{ name, role: (entry ? text(entry.role) : null) ?? "Character" }];
  });
}

/**
 * The scenario as it stood when the student practiced.
 *
 * DELIBERATELY NAME-ONLY. The snapshot also carries `background` and
 * `criteria`, and the browser strip shows neither — it reports only THAT
 * author criteria applied. The export keeps that boundary: an exported case
 * brief is a distributable copy of someone's scenario.
 */
export function ScenarioSnapshotPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "scenario") return null;
  const { caseName, avatars, criteria } = report.input;
  const characters = scenarioCharacters(avatars);

  return (
    <Section title="This scenario as it was when you practiced">
      <LabeledRow label="Scenario" value={cleanPdfText(caseName)} />
      {characters.map((character, index) => (
        <LabeledRow
          key={`${character.name}-${index}`}
          label={index === 0 ? "Characters" : ""}
          value={`${character.name} · ${character.role}`}
        />
      ))}
      <LabeledRow
        label="Evaluation criteria"
        value={
          criteria && criteria.trim()
            ? "Criteria applied"
            : "No author criteria"
        }
      />
      <CardNote>
        The scenario brief and the author&apos;s criteria text are not
        reproduced in this export.
      </CardNote>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Interview family                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The pinned problem and the graded process.
 *
 * EXHIBITS ARE OMITTED ENTIRELY — not "revealed ones only". The browser panel
 * can show a revealed exhibit because the student already saw it in session;
 * a downloadable file is a different artifact, and the question prompt plus
 * the process grade is what a student reads a report for.
 */
export function ProblemInterviewPdfSection({ report }: { report: ReportDTO }) {
  const problem =
    report.input?.kind === "interview"
      ? asProblemSessionSnapshot(report.input.problem)
      : null;

  if (!problem) return null;
  const meta = [problem.question.family, problem.question.difficulty]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <Section title="The problem">
        <Paragraph tone="display">
          {cleanPdfText(problem.question.title)}
        </Paragraph>
        {meta ? <Paragraph tone="muted">{meta}</Paragraph> : null}
        <Paragraph>{cleanPdfText(problem.question.prompt)}</Paragraph>
      </Section>
      <ProcessChecklist
        framework={problem.framework}
        results={record(report.outcome)?.processSteps}
        title="Process steps"
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Difficult conversation and questioned personas                              */
/* -------------------------------------------------------------------------- */

export function DifficultConversationPdfSection({
  report,
}: {
  report: ReportDTO;
}) {
  if (report.input?.kind !== "difficult-conversation") return null;
  const outcome = asConversationOutcome(report.outcome);
  const status = outcome?.objectiveStatus;

  return (
    <>
      {status ? (
        <Section title="Outcome record">
          <Paragraph tone="display">
            {OBJECTIVE_LABELS[status] ?? titleCase(status)}
          </Paragraph>
          {outcome?.objectiveNote ? (
            <Paragraph>{cleanPdfText(outcome.objectiveNote)}</Paragraph>
          ) : null}
          {outcome?.inRoleReaction ? (
            <Paragraph>{cleanPdfText(outcome.inRoleReaction)}</Paragraph>
          ) : null}
          <NotAScore />
        </Section>
      ) : null}
      <ProcessChecklist
        framework={toPublicFramework(COURAGEOUS_CONVERSATION_FRAMEWORK)}
        results={record(report.outcome)?.[CONVERSATION_STEPS_OUTCOME_KEY]}
        title="The five moves"
      />
    </>
  );
}

/**
 * Persona behaviour counts, the checklist, and what surfaced.
 *
 * Reads `asPersonaAnalysis` only — the coded utterances the browser panel can
 * expand are student speech and stay out of the export, and a hidden fact is
 * reported as elicited-or-not, never by its content beyond the label the
 * browser already shows.
 */
export function PersonaModePdfSection({ report }: { report: ReportDTO }) {
  const analysis = asPersonaAnalysis(report.outcome);

  if (!analysis) return null;
  const framework = frameworkFor(analysis);
  const counts = Object.entries(analysis.counts).filter(
    ([key, value]) => key in CODE_LABELS && typeof value === "number",
  );

  return (
    <>
      {counts.length ? (
        <Section title="Communication behavior counts">
          {counts.map(([key, value]) => (
            <LabeledRow
              key={key}
              label={CODE_LABELS[key] ?? key}
              value={String(value)}
            />
          ))}
        </Section>
      ) : null}
      <ProcessChecklist
        framework={toPublicFramework(framework)}
        results={analysis.steps}
        title={framework.label}
      />
      {analysis.facts.length || analysis.cues.length ? (
        <Section title="What surfaced">
          {analysis.facts.map((fact) => (
            <LabeledRow
              key={fact.id}
              label={fact.elicited ? "Drawn out" : "Not reached"}
              value={fact.label}
            />
          ))}
          {analysis.cues.map((cue) => (
            <LabeledRow
              key={cue.id}
              label={cue.label}
              value={titleCase(cue.status)}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Networking                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The networking outcome record.
 *
 * `goal` is report-visible by design (16-CONTEXT.md) and was never admitted to
 * the avatar's context; printing it here matches the browser panel.
 */
export function NetworkingPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "networking") return null;
  const outcome = asNetworkingOutcome(report.outcome);

  if (!outcome) return null;

  return (
    <Section title="Outcome record">
      <LabeledRow label="Your goal" value={cleanPdfText(report.input.goal)} />
      <LabeledRow
        label="Did you make the ask?"
        value={outcome.askMade ? "Yes" : "No"}
      />
      <LabeledRow
        label="How it landed"
        value={formatAskOutcome(outcome.askOutcome)}
      />
      <LabeledRow
        label="Common ground"
        value={
          text(outcome.commonGround) ?? "None identified."
        }
      />
      <NotAScore />
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Pitch — elevator                                                            */
/* -------------------------------------------------------------------------- */

/** Who the student pitched to, disclosed after the session as the page does. */
export function ElevatorPitchPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "pitch" || report.input.pitchKind !== "elevator")
    return null;
  const listener = resolveElevatorListener(report.input.listenerPersona);

  return (
    <Section title="Your listener">
      <LabeledRow
        label="You pitched to"
        value={`${listener.name} · ${listener.role}`}
      />
      {listener.temperament ? (
        <LabeledRow label="Temperament" value={listener.temperament} />
      ) : null}
      {listener.interests.length ? (
        <LabeledRow label="Interests" value={listener.interests.join("; ")} />
      ) : null}
      {listener.priorities.length ? (
        <LabeledRow label="Priorities" value={listener.priorities.join("; ")} />
      ) : null}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Pitch — deck family                                                         */
/* -------------------------------------------------------------------------- */

function isDeckPitch(report: ReportDTO): boolean {
  return report.input?.kind === "pitch" && report.input.pitchKind === "deck";
}

/**
 * Slide coverage, the reveal timeline and scheduled-vs-actual time.
 *
 * Slide CONTENTS are never exported — only which slide index was reached and
 * when. The overrun is noted and deliberately unscored, as on the page.
 */
export function DeckTimelinePdfSection({ report }: { report: ReportDTO }) {
  if (!isDeckPitch(report) || report.input?.kind !== "pitch") return null;
  const declared = finite(report.input.slideCount);
  const slideCount = declared !== null && declared > 0 ? Math.trunc(declared) : null;
  const mark = finite(report.slideHighWaterMark);
  const highWater = mark !== null && mark >= 0 ? Math.trunc(mark) : null;
  const shown = highWater !== null ? highWater + 1 : 0;
  const reveals = report.slideReveals ?? [];
  const budget = finite(report.timeBudgetSeconds);
  const elapsed = finite(report.elapsedSeconds);
  const overrun =
    budget !== null && elapsed !== null && elapsed > budget
      ? elapsed - budget
      : null;

  const coverage =
    slideCount !== null
      ? `${shown} of ${slideCount} slides`
      : highWater !== null
        ? `Furthest slide shown: slide ${highWater + 1}`
        : "No slides were recorded as shown";
  const unshown =
    slideCount !== null && shown < slideCount
      ? shown + 1 === slideCount
        ? `Slide ${slideCount} was never shown`
        : `Slides ${shown + 1}-${slideCount} were never shown`
      : null;

  const timing =
    budget !== null && elapsed !== null
      ? `Scheduled ${formatTimecode(budget)} · Ran ${formatTimecode(elapsed)}${
          overrun !== null ? `, ${formatTimecode(overrun)} over` : ""
        }`
      : budget !== null
        ? `Scheduled ${formatTimecode(budget)}`
        : elapsed !== null
          ? `Ran ${formatTimecode(elapsed)}`
          : null;

  return (
    <Section title="Deck session">
      <LabeledRow label="Slides shown" value={coverage} />
      {unshown ? <LabeledRow label="Never reached" value={unshown} /> : null}
      {timing ? <LabeledRow label="Session time" value={timing} /> : null}
      {reveals.length ? (
        <>
          <Paragraph tone="muted">Reveal timeline</Paragraph>
          {reveals.map((reveal, index) => (
            <LabeledRow
              key={`${reveal.index}-${reveal.atTurnIndex}-${index}`}
              label={`Slide ${reveal.index + 1}`}
              value={formatTimecode(Math.max(0, Math.round(reveal.atElapsedSeconds)))}
            />
          ))}
        </>
      ) : null}
    </Section>
  );
}

type NegotiationOutcome = {
  dealReached: boolean;
  settledPriceUsd: number | null;
  settledEquityPct: number | null;
  negotiationNotes: string | null;
};

function asNegotiationOutcome(value: unknown): NegotiationOutcome | null {
  const v = record(value);

  if (!v) return null;
  const view: NegotiationOutcome = {
    dealReached: v.dealReached === true,
    settledPriceUsd: finite(v.settledPriceUsd),
    settledEquityPct: finite(v.settledEquityPct),
    negotiationNotes: text(v.negotiationNotes),
  };

  if (
    !view.dealReached &&
    view.settledPriceUsd === null &&
    view.settledEquityPct === null &&
    view.negotiationNotes === null
  ) {
    return null;
  }

  return view;
}

function rangeRelation(
  value: number | null,
  min: number,
  max: number,
): string | null {
  if (value === null) return null;
  if (value < min) return "below the range";
  if (value > max) return "above the range";

  return "inside the range";
}

/**
 * Ask / settled / fair range — three distinct sources, never derived from each
 * other, exactly as `NegotiationTriplePanel` reads them.
 *
 * The fair-value band WAS hidden during the meeting and is revealed after it,
 * on the page and here. That is a post-session reveal, not a leak: the export
 * only ever exists for a completed, graded session.
 */
export function NegotiationTriplePdfSection({ report }: { report: ReportDTO }) {
  if (!isDeckPitch(report) || report.input?.kind !== "pitch") return null;
  const mode = getDeckMode(report.typeSlug);

  if (!mode?.negotiates) return null;
  const askPrice = finite(report.input.askPriceUsd);
  const askEquity = finite(report.input.askEquityPct);
  const band = report.input.fairValueBand;
  const outcome = asNegotiationOutcome(report.outcome);
  const settledPrice = outcome?.settledPriceUsd ?? null;
  const settledEquity = outcome?.settledEquityPct ?? null;
  const noDeal =
    !outcome?.dealReached || (settledPrice === null && settledEquity === null);

  if (askPrice === null && askEquity === null && !band && !outcome) return null;
  const priceRelation = band
    ? rangeRelation(settledPrice, band.priceUsdMin, band.priceUsdMax)
    : null;
  const equityRelation = band
    ? rangeRelation(settledEquity, band.equityPctMin, band.equityPctMax)
    : null;

  return (
    <Section title="Ask, settled and fair range">
      <CardGrid>
        <Card label="Your ask">
          <CardNote>{`Price: ${askPrice !== null ? usd(askPrice) : "Not recorded"}`}</CardNote>
          <CardNote>{`Equity: ${askEquity !== null ? equity(askEquity) : "Not recorded"}`}</CardNote>
        </Card>
        <Card label="Settled">
          {noDeal ? (
            <CardNote>No deal reached</CardNote>
          ) : (
            <>
              <CardNote>{`Price: ${settledPrice !== null ? usd(settledPrice) : "Not recorded"}`}</CardNote>
              <CardNote>{`Equity: ${settledEquity !== null ? equity(settledEquity) : "Not recorded"}`}</CardNote>
            </>
          )}
        </Card>
        <Card label="Investor's fair range">
          {band ? (
            <>
              <CardNote>{`Price: ${usd(band.priceUsdMin)}-${usd(band.priceUsdMax)}`}</CardNote>
              <CardNote>{`Equity: ${equity(band.equityPctMin)}-${equity(band.equityPctMax)}`}</CardNote>
            </>
          ) : (
            <CardNote>Not recorded</CardNote>
          )}
          <CardNote>
            Hidden from you during the meeting - shown now so you can compare.
          </CardNote>
        </Card>
      </CardGrid>
      {!noDeal && priceRelation ? (
        <LabeledRow label="Settled price" value={priceRelation} />
      ) : null}
      {!noDeal && equityRelation ? (
        <LabeledRow label="Settled equity" value={equityRelation} />
      ) : null}
      {outcome?.negotiationNotes ? (
        <Paragraph>{outcome.negotiationNotes}</Paragraph>
      ) : null}
      <NotAScore />
    </Section>
  );
}

const FUNDING_POSITIONS = ["full", "partial", "declined"] as const;
const FUNDING_POSITION_LABELS: Record<string, string> = {
  full: "Fully funded",
  partial: "Partially funded",
  declined: "Declined",
};
const BUYER_POSITIONS = ["interested", "needs-more", "declined"] as const;
const BUYER_POSITION_LABELS: Record<string, string> = {
  interested: "Interested",
  "needs-more": "Needs more",
  declined: "Declined",
};

function oneOf(value: unknown, allowed: readonly string[]): string | null {
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

/**
 * The per-mode descriptive, UNSCORED deck verdict (funding, product, talk).
 *
 * `pitch-deck` is owned by `NegotiationTriplePdfSection` and `pitch-general`
 * declares no outcome panel — both facts come off the `DECK_MODES` table
 * rather than being guessed here, the same way `DeckVerdictPanel` resolves
 * them.
 */
export function DeckVerdictPdfSection({ report }: { report: ReportDTO }) {
  if (!isDeckPitch(report)) return null;
  const mode = getDeckMode(report.typeSlug);

  if (!mode || mode.slug === "pitch-deck" || !mode.hasOutcomePanel) return null;
  const outcome = record(report.outcome);

  if (!outcome) return null;
  const inputs = deckModeInputs(report);
  const rows: Array<{ label: string; value: string }> = [];

  if (mode.slug === "pitch-funding") {
    const requested =
      inputs?.mode === "pitch-funding" ? finite(inputs.requestedAmountUsd) : null;
    const position = oneOf(outcome.fundingPosition, FUNDING_POSITIONS);
    const funded = finite(outcome.fundedAmountUsd);
    const rationale = text(outcome.fundingRationale);

    if (requested !== null)
      rows.push({ label: "You requested", value: usd(requested) });
    if (position)
      rows.push({
        label: "The reviewer would fund",
        value: FUNDING_POSITION_LABELS[position],
      });
    if (funded !== null)
      rows.push({ label: "Funded amount", value: usd(funded) });
    if (rationale) rows.push({ label: "Rationale", value: rationale });
  } else if (mode.slug === "pitch-product") {
    const position = oneOf(outcome.buyerPosition, BUYER_POSITIONS);
    const objection = text(outcome.blockingObjection);

    if (position)
      rows.push({
        label: "Buyer position",
        value: BUYER_POSITION_LABELS[position],
      });
    rows.push({
      label: "Blocking objection",
      value: objection ?? "No blocking objection was recorded.",
    });
    if (!position && !objection) rows.length = 0;
  } else if (mode.slug === "pitch-talk") {
    const declared =
      inputs?.mode === "pitch-talk" ? text(inputs.talkTakeaway) : null;
    const heard = text(outcome.takeawayHeard);
    const matched =
      typeof outcome.matchedDeclaredTakeaway === "boolean"
        ? outcome.matchedDeclaredTakeaway
          ? "This matches the takeaway you declared going in."
          : "This does not match the takeaway you declared going in."
        : null;

    if (declared) rows.push({ label: "You declared", value: declared });
    if (heard) rows.push({ label: "The audience left with", value: heard });
    if (matched) rows.push({ label: "Takeaway match", value: matched });
  }

  if (!rows.length) return null;

  return (
    <Section title={`${mode.cardTitle} verdict`}>
      {rows.map((row) => (
        <LabeledRow key={row.label} label={row.label} value={row.value} />
      ))}
      <NotAScore />
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Technical coding                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The PUBLIC assignment and the graded process checklist.
 *
 * `report.input.assignment` is already the public projection
 * (`toPublicTechnicalAssignment` strips the reference solution, hint ladder,
 * hidden tests, rubric anchors and execution limits), and the model solution
 * is fetched by the browser from a separate owner-only route — it is not on
 * the DTO and must never reach this document.
 *
 * Visible tests print their LABELS only. The previous version of this section
 * rendered `JSON.stringify(test.input)` in an unembedded Courier: raw stored
 * fixtures, in a font no reader is guaranteed to have.
 */
export function TechnicalCodingPdfSection({ report }: { report: ReportDTO }) {
  if (report.input?.kind !== "technical-coding") return null;
  const { assignment, language } = report.input;
  const constraints = assignment.constraints ?? [];
  const publicTests = assignment.publicTests ?? [];

  return (
    <>
      <Section title="The problem">
        <LabeledRow
          label="Language"
          value={TECHNICAL_CODING_LANGUAGE_LABEL[language]}
        />
        {assignment.expectedComplexity ? (
          <LabeledRow
            label="Target complexity"
            value={cleanPdfText(assignment.expectedComplexity)}
          />
        ) : null}
        <Paragraph tone="display">{cleanPdfText(assignment.title)}</Paragraph>
        <Paragraph>{cleanPdfText(assignment.statement)}</Paragraph>
        {constraints.map((constraint) => (
          <Bullet key={constraint} title={cleanPdfText(constraint)} />
        ))}
      </Section>
      {publicTests.length ? (
        <Section title="Visible test cases">
          {publicTests.map((test) => (
            <Bullet key={test.id} title={cleanPdfText(test.label)} />
          ))}
          <CardNote>
            Test inputs and expected values are not reproduced in this export.
          </CardNote>
        </Section>
      ) : null}
      <ProcessChecklist
        framework={toPublicFramework(TECHNICAL_CODING_FRAMEWORK)}
        results={record(report.outcome)?.[CODING_STEPS_OUTCOME_KEY]}
        title="Process steps"
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Composition                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Everything that must be read before the scores: the practice-only persona
 * disclaimer and the named early-end outcome. Rendered through the document's
 * LEAD seam, in flow, where it cannot be left unopened.
 */
export function SpecialtyReportPdfLead({
  report,
}: {
  report: ReportDTO;
}): ReactNode {
  return (
    <>
      <PersonaDisclaimerPdfSection report={report} />
      <PitchEarlyEndPdfSection report={report} />
      <ConversationEndPdfSection report={report} />
    </>
  );
}

/**
 * Every mode's analysis sections, in one order for every report. Each one
 * self-nulls, so a report of any type renders exactly the families it has
 * data for and nothing else.
 */
export function SpecialtyReportPdfSections({
  report,
}: {
  report: ReportDTO;
}): ReactNode {
  return (
    <>
      <ScenarioSnapshotPdfSection report={report} />
      <ProblemInterviewPdfSection report={report} />
      <DifficultConversationPdfSection report={report} />
      <PersonaModePdfSection report={report} />
      <NetworkingPdfSection report={report} />
      <ElevatorPitchPdfSection report={report} />
      <DeckTimelinePdfSection report={report} />
      <NegotiationTriplePdfSection report={report} />
      <DeckVerdictPdfSection report={report} />
      <TechnicalCodingPdfSection report={report} />
      <DisengagementDeclinePdfSection report={report} />
    </>
  );
}
