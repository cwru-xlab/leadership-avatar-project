/**
 * The shared, general report sections every interview PDF export carries.
 *
 * SCOPE: this module owns only the sections that are the SAME for every
 * interview report — cover, score cards, executive overview, details,
 * evaluator summary, findings, statistics, delivery, category and rubric
 * notes, and the check-in disclosure. Mode-specific and specialty panels do
 * NOT belong here; they arrive through the `extraSections` seam on
 * `InterviewReportDocument` (see `./document`).
 *
 * MOMENTS IS DELIBERATELY OMITTED. The report page's Moments section is a
 * transcript-and-timeline surface: it depends on per-answer excerpts loaded
 * from S3 (`lib/report/moments-loader.ts`, which fills `report.moments` only
 * on a single-report read) and on a scrubbable clock. The export is a static
 * performance summary, not a transcript artifact, so it does not reproduce
 * student speech. `report.moments.clock` IS still read — but only to re-clock
 * the visual episode timecodes (`reclockVisual`) so the Delivery figures agree
 * with the page. If you are adding answer excerpts here, stop: that is a
 * product decision, not a rendering gap.
 *
 * No section measures text, tracks a y cursor, or decides a page break.
 */

import type { ReportDTO } from "@/lib/report/dto";

import React from "react";
import { Text, View } from "@react-pdf/renderer";

import {
  Bullet,
  Callout,
  Card,
  CardGrid,
  CardNote,
  cleanPdfText,
  Figure,
  Heading,
  LabeledRow,
  Paragraph,
  Section,
  Subheading,
  usePdfFonts,
} from "./primitives";
import { COLOR, PAGE, SIZE, SPACE } from "./tokens";

import { listRubricDimensionsForSlug } from "@/lib/engine/resolve";
import {
  formatTimecode,
  visualBands,
  visualBodyLanguageBands,
  visualObservationCaveat,
  visualObservationRows,
  vocalBands,
  type MetricBandRow,
} from "@/lib/metrics/bands";
import {
  applyCheckInHiding,
  checkInCoaching,
  CHECK_IN_ANSWER_LABELS,
  CHECK_IN_FLAG_IDS,
  CHECK_IN_FLAGS,
  type CheckInAnswers,
} from "@/lib/report/check-in";
import { fallbackClock, reclockVisual } from "@/lib/report/moments";
import { rubricItemKey, rubricItemLabel } from "@/lib/report/rubric-labels";
import {
  resolveCardState,
  SCORE_LABELS,
  scoreLevel,
  UNSCORED_COPY,
} from "@/lib/report/score-card-state";
import {
  displayReportTitle,
  formatReportWhen,
  typeLabelForReport,
} from "@/lib/report/title";

/* -------------------------------------------------------------------------- */
/* Derived view model                                                          */
/* -------------------------------------------------------------------------- */

/**
 * The metric rows the export may show, with every check-in-hidden row already
 * removed. Computed ONCE so Statistics and Delivery cannot disagree about what
 * the student denied — the exact bug a per-section recomputation invites.
 */
export type DeliveryView = {
  /** Visual metrics re-clocked to the session clock, before check-in hiding.
   * The disclosure section needs this (it states when a flag was observed). */
  rawVisual: ReportDTO["metrics"]["visual"];
  /** Visual metrics after check-in hiding, or null when visual is unscorable. */
  visual: ReportDTO["metrics"]["visual"];
  vocal: ReportDTO["metrics"]["vocal"];
  cameraRows: MetricBandRow[];
  bodyRows: MetricBandRow[];
  observationRows: MetricBandRow[];
};

export function resolveDeliveryView(report: ReportDTO): DeliveryView {
  const rawVisual =
    report.metrics.visual &&
    report.metrics.visualUnscored !== "CAMERA_OFF_OPTOUT"
      ? reclockVisual(
          report.metrics.visual,
          report.moments?.clock ?? fallbackClock(report.metrics.visual),
        )
      : null;
  const checked = rawVisual
    ? applyCheckInHiding(rawVisual, report.checkIn ?? {})
    : null;
  const visual = checked?.visual ?? null;
  const hidden = checked?.hiddenRowLabels ?? new Set<string>();
  const keep = (rows: MetricBandRow[]) =>
    rows.filter((row) => !hidden.has(row.label));

  return {
    rawVisual,
    visual,
    vocal:
      report.metrics.vocal &&
      report.metrics.vocalUnscored !== "TYPED_ONLY" &&
      report.metrics.vocal.coverage.spoken_seconds > 0
        ? report.metrics.vocal
        : null,
    cameraRows: visual ? keep(visualBands(visual)) : [],
    bodyRows: visual ? keep(visualBodyLanguageBands(visual)) : [],
    observationRows: visual ? keep(visualObservationRows(visual)) : [],
  };
}

/** The first two sentences of the evaluator's summary, used as the lede. */
export function executiveSummary(summary: string): string {
  const sentences = summary.match(/[^.!?。！？]+[.!?。！？]+(?:\s|$)?/g) ?? [
    summary,
  ];

  return sentences.slice(0, 2).join("").trim() || summary;
}

function sourceLabel(
  source: "resume" | "conversation" | "both" | null | undefined,
) {
  if (source === "resume") return "Source: resume";
  if (source === "conversation") return "Source: conversation";
  if (source === "both") return "Source: resume + conversation";

  return null;
}

/** The export's whole text, for font-stack resolution. See `./fonts`. */
export function reportTextCorpus(report: ReportDTO): string {
  return JSON.stringify(report);
}

/* -------------------------------------------------------------------------- */
/* Cover                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The CWRU Blue cover banner.
 *
 * It bleeds to all three top page edges, achieved with negative margins that
 * cancel the page's own padding rather than with absolute positioning. That
 * matters: the banner stays in the content flow, so react-pdf grows it to fit
 * however many lines the title needs and pushes the rest of page one down by
 * exactly that much. An absolutely positioned banner would need a hand-
 * measured spacer underneath it, and a title one line longer than the
 * measurement assumed would print on top of the next section — the class of
 * bug this renderer exists to remove. The title is never truncated.
 */
/**
 * The cover eyebrow. An interview export keeps the exact wording it shipped
 * with; every other supported mode gets the session wording, because
 * "Post-interview" would be a false claim on a networking or deck report.
 */
export function coverEyebrow(report: ReportDTO): string {
  return report.input?.kind === "interview"
    ? "Post-interview performance report"
    : "Post-session performance report";
}

export function CoverBanner({ report }: { report: ReportDTO }) {
  const fonts = usePdfFonts();
  const title = cleanPdfText(
    displayReportTitle({
      title: report.title,
      typeSlug: report.typeSlug,
      input: report.input,
    }),
  );

  return (
    <View
      style={{
        backgroundColor: COLOR.blue,
        marginTop: -PAGE.paddingTop,
        marginHorizontal: -PAGE.margin,
        marginBottom: SPACE.sectionGap,
        paddingTop: PAGE.paddingTop,
        paddingBottom: 30,
        paddingHorizontal: PAGE.margin,
        // A 3-line title still fits one page with the glance cards below it;
        // this only sets the floor so a short title keeps the cover's weight.
        minHeight: 150,
      }}
      wrap={false}
    >
      <View
        style={{
          width: 42,
          height: 4,
          backgroundColor: COLOR.orange,
          marginBottom: 14,
        }}
      />
      <Text
        style={{
          fontSize: SIZE.coverEyebrow,
          color: COLOR.white,
          fontFamily: fonts.body,
          fontWeight: 700,
          marginBottom: 20,
        }}
      >
        {coverEyebrow(report)}
      </Text>
      <Text
        style={{
          fontSize: SIZE.coverTitle,
          color: COLOR.white,
          fontFamily: fonts.display,
          lineHeight: 1.2,
        }}
      >
        {title}
      </Text>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Performance at a glance                                                     */
/* -------------------------------------------------------------------------- */

const SCORE_CARDS = [
  ["Visual & environment", "visual"],
  ["Vocal delivery", "vocal"],
  ["Content & structure", "content"],
  ["Behavioral & mindset", "behavioral"],
] as const;

export function ScoreCards({ report }: { report: ReportDTO }) {
  const fonts = usePdfFonts();

  return (
    <CardGrid>
      {SCORE_CARDS.map(([label, key]) => {
        const score = report.scores?.[key] ?? null;
        const isDelivery = key === "visual" || key === "vocal";
        const state = isDelivery
          ? resolveCardState(
              report.metrics.cameraMode,
              key === "visual"
                ? report.metrics.visualUnscored
                : report.metrics.vocalUnscored,
              score,
            )
          : score == null
            ? "not_scored"
            : "scored";

        // `resolveCardState` only returns "scored" for a numeric score; the
        // type guard keeps that contract checkable rather than assumed.
        if (state === "scored" && typeof score === "number") {
          const level = scoreLevel(score);

          return (
            <Card key={key} label={label}>
              <Figure
                qualifier={SCORE_LABELS[level]}
                qualifierColor={level >= 4 ? COLOR.green : COLOR.blue}
                size={SIZE.figure}
                unit="/ 5"
                value={String(level)}
              />
            </Card>
          );
        }
        const copy = UNSCORED_COPY[state === "scored" ? "not_scored" : state];

        return (
          <Card key={key} label={label}>
            <Text
              style={{
                fontSize: SIZE.subheading,
                color: COLOR.muted,
                fontFamily: fonts.body,
                fontWeight: 700,
                marginBottom: SPACE.tight,
              }}
            >
              {copy.headline}
            </Text>
            <Text
              style={{
                fontSize: SIZE.micro,
                color: COLOR.muted,
                fontFamily: fonts.body,
                lineHeight: 1.3,
              }}
            >
              {copy.subLine}
            </Text>
          </Card>
        );
      })}
    </CardGrid>
  );
}

export function GlanceSection({ report }: { report: ReportDTO }) {
  const practiceNext = report.reportStructured?.practice_next;

  return (
    <>
      <Section title="Performance at a glance">
        <ScoreCards report={report} />
      </Section>
      {practiceNext ? (
        <Callout label="Practice next">{cleanPdfText(practiceNext)}</Callout>
      ) : null}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Overview, details, evaluator summary                                        */
/* -------------------------------------------------------------------------- */

export function ExecutiveOverviewSection({ report }: { report: ReportDTO }) {
  const summary = report.reportStructured?.overall_summary;

  return (
    <Section title="Executive overview">
      {summary ? (
        <Paragraph>{cleanPdfText(executiveSummary(summary))}</Paragraph>
      ) : report.reportMarkdown ? null : (
        <Paragraph tone="muted">
          No written evaluator summary was available for this report.
        </Paragraph>
      )}
    </Section>
  );
}

export function ReportDetailsSection({ report }: { report: ReportDTO }) {
  const interview = report.input?.kind === "interview" ? report.input : null;

  return (
    <Section title="Report details">
      <LabeledRow
        label={interview ? "Interview type" : "Practice type"}
        value={typeLabelForReport(report.typeSlug)}
      />
      {/* With a posting attached, the preset's generic roleTitle is not the
          role practiced for. The posting itself never enters the export. */}
      {interview?.jobDescriptionText?.trim() ? (
        <LabeledRow label="Job posting" value="Attached" />
      ) : interview?.roleTitle ? (
        <LabeledRow
          label="Target role"
          value={cleanPdfText(interview.roleTitle)}
        />
      ) : null}
      {interview?.industry ? (
        <LabeledRow label="Industry" value={cleanPdfText(interview.industry)} />
      ) : null}
      {interview?.interviewerName ? (
        <LabeledRow
          label="Interviewer"
          value={cleanPdfText(interview.interviewerName)}
        />
      ) : null}
      <LabeledRow
        label="Completed"
        value={
          report.completedAt
            ? formatReportWhen(report.completedAt)
            : "Not recorded"
        }
      />
      <LabeledRow label="Transcript turns" value={String(report.turnCount)} />
      {report.elapsedSeconds != null ? (
        <LabeledRow
          label="Session length"
          value={`${Math.floor(report.elapsedSeconds / 60)}m ${report.elapsedSeconds % 60}s`}
        />
      ) : null}
    </Section>
  );
}

/**
 * Renders the evaluator's own prose — the full structured summary when the
 * lede above did not already say all of it, or the legacy markdown body.
 *
 * The markdown path parses only the three constructs `composeReportMarkdown`
 * emits (ATX heading, `-` bullet, paragraph) and strips inline emphasis. It is
 * not a general markdown renderer, and it is only ever reached by pre-
 * structured-report rows.
 */
export function EvaluatorSummarySection({ report }: { report: ReportDTO }) {
  const summary = report.reportStructured?.overall_summary;

  if (summary) {
    if (executiveSummary(summary) === summary) return null;

    return (
      <Section title="Evaluator summary">
        <Paragraph>{cleanPdfText(summary)}</Paragraph>
      </Section>
    );
  }
  if (!report.reportMarkdown) return null;

  return (
    <View style={{ marginBottom: SPACE.sectionGap }}>
      <Heading>Evaluator summary</Heading>
      <LegacyMarkdown source={report.reportMarkdown} />
    </View>
  );
}

function LegacyMarkdown({ source }: { source: string }) {
  const blocks = source.replace(/\r\n?/g, "\n").split("\n");

  return (
    <>
      {blocks.map((raw, index) => {
        const line = raw.trim();

        if (!line) return null;
        const inline = (text: string) =>
          cleanPdfText(text.replace(/[*_`]/g, ""));
        const headingMatch = /^#{1,3}\s+(.+)$/.exec(line);

        if (headingMatch)
          return <Heading key={index}>{inline(headingMatch[1])}</Heading>;
        const bulletMatch = /^[-*+]\s+(.+)$/.exec(line);

        if (bulletMatch)
          return <Bullet key={index} title={inline(bulletMatch[1])} />;

        return <Paragraph key={index}>{inline(line)}</Paragraph>;
      })}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Findings                                                                    */
/* -------------------------------------------------------------------------- */

export function StrengthsSection({ report }: { report: ReportDTO }) {
  const strengths = report.reportStructured?.strengths ?? [];

  if (!strengths.length) return null;

  return (
    <Section title="What worked well">
      {strengths.map((item, index) => (
        <Bullet
          key={index}
          detail={cleanPdfText(item.detail)}
          tail={
            [
              sourceLabel(item.source),
              item.evidence
                ? `Evidence: "${cleanPdfText(item.evidence)}"`
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || null
          }
          title={cleanPdfText(item.title)}
        />
      ))}
    </Section>
  );
}

export function GrowthAreasSection({ report }: { report: ReportDTO }) {
  const growth = report.reportStructured?.growth_areas ?? [];

  if (!growth.length) return null;

  return (
    <Section title="Opportunities to improve">
      {growth.map((item, index) => (
        <Bullet
          key={index}
          detail={cleanPdfText(item.detail)}
          tail={
            [
              sourceLabel(item.source),
              item.suggestion
                ? `Try this: ${cleanPdfText(item.suggestion)}`
                : null,
              item.timecodes.length
                ? `Observed at ${item.timecodes.join(", ")}.`
                : null,
            ]
              .filter(Boolean)
              .join(" · ") || null
          }
          title={cleanPdfText(item.title)}
        />
      ))}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Statistics                                                                  */
/* -------------------------------------------------------------------------- */

type Stat = { label: string; value: string; unit: string; note: string };

/**
 * The headline figures, derived from the same band functions the report page
 * uses so a figure and its band word can never disagree.
 */
function statsFor(view: DeliveryView): Stat[] {
  const stats: Stat[] = [];

  if (view.vocal) {
    const vocal = view.vocal;
    const minutes = Math.max(vocal.coverage.spoken_seconds / 60, 1 / 60);
    const bands = Object.fromEntries(
      vocalBands(vocal).map((row) => [row.label, row.value]),
    );
    const rate = Math.round(vocal.words_per_minute);
    const paceNote =
      rate < 100
        ? "Below interview target: 100-159 wpm"
        : rate > 159
          ? "Above interview target: 100-159 wpm"
          : "In interview target: 100-159 wpm";

    stats.push({
      label: "Speech rate",
      value: String(rate),
      unit: "wpm",
      note: `${bands.Pace} · ${paceNote}`,
    });
    stats.push({
      label: "Filler words",
      value: String(vocal.filler_word_count),
      unit: "total",
      note: `${bands["Filler words"]} · ${(vocal.filler_word_count / minutes).toFixed(1)} per spoken minute`,
    });
    stats.push({
      label: "Pauses",
      value: String(vocal.pause_count),
      unit: "total",
      note: `${bands.Pauses} · ${(vocal.pause_count / minutes).toFixed(1)} per spoken minute`,
    });
    stats.push({
      label: "Volume consistency",
      value: String(Math.round(vocal.volume_consistency * 100)),
      unit: "%",
      note: bands.Volume,
    });
    stats.push({
      label: "Speaking time",
      value: formatTimecode(vocal.coverage.spoken_seconds),
      unit: "spoken",
      note: `Across ${vocal.coverage.spoken_turns} answer${vocal.coverage.spoken_turns === 1 ? "" : "s"}`,
    });
  }
  if (view.visual) {
    const visual = view.visual;
    const bands = Object.fromEntries(
      visualBands(visual).map((row) => [row.label, row.value]),
    );

    if (typeof visual.face_presence_pct === "number") {
      stats.push({
        label: "On camera",
        value: String(Math.round(visual.face_presence_pct)),
        unit: "%",
        note: bands["On camera"] ?? "Measured during capture",
      });
    }
    stats.push({
      label: "Eye contact",
      value: String(Math.round(visual.eye_contact_pct)),
      unit: "%",
      note: bands["Eye contact"],
    });
    stats.push({
      label: "Framing",
      value: String(Math.round(visual.camera_centered_pct)),
      unit: "%",
      note: bands.Framing,
    });
  }

  return stats;
}

export function StatisticsSection({ view }: { view: DeliveryView }) {
  const stats = statsFor(view);

  if (!stats.length) return null;

  return (
    <Section title="Statistics">
      <CardGrid>
        {stats.map((stat) => (
          <Card key={stat.label} label={stat.label}>
            <Figure unit={stat.unit} value={stat.value} />
            <CardNote>{stat.note}</CardNote>
          </Card>
        ))}
      </CardGrid>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Delivery                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A band row. The variable "Worth attention" phrase goes in the wrapping value
 * column, never beside the fixed-width label, so a poor-performance report
 * cannot collide with its own metric values.
 */
function MetricRows({ rows }: { rows: MetricBandRow[] }) {
  return (
    <>
      {rows.map((row) => (
        <LabeledRow
          key={row.label}
          label={row.label}
          value={`${row.value}${row.offTarget ? " · Worth attention" : ""}`}
        />
      ))}
    </>
  );
}

export function DeliverySection({
  report,
  view,
}: {
  report: ReportDTO;
  view: DeliveryView;
}) {
  const notes = report.reportStructured?.category_notes;

  if (
    !view.cameraRows.length &&
    !view.vocal &&
    !view.bodyRows.length &&
    !view.observationRows.length
  )
    return null;

  return (
    <Section title="Delivery">
      {view.cameraRows.length ? (
        <>
          <Subheading>On camera</Subheading>
          <MetricRows rows={view.cameraRows} />
          {notes?.visual ? (
            <Paragraph tone="muted">{cleanPdfText(notes.visual)}</Paragraph>
          ) : null}
        </>
      ) : null}
      {view.vocal ? (
        <>
          <Subheading>Voice</Subheading>
          <MetricRows rows={vocalBands(view.vocal)} />
          {notes?.vocal ? (
            <Paragraph tone="muted">{cleanPdfText(notes.vocal)}</Paragraph>
          ) : null}
        </>
      ) : null}
      {view.bodyRows.length ? (
        <>
          <Subheading>Body language</Subheading>
          <MetricRows rows={view.bodyRows} />
        </>
      ) : null}
      {view.observationRows.length && view.visual ? (
        <>
          <Subheading>Observations</Subheading>
          <Paragraph tone="muted">
            Things the camera recorded during the session. These do not affect
            any score.
          </Paragraph>
          <MetricRows rows={view.observationRows} />
          {visualObservationCaveat(view.visual) ? (
            <Paragraph tone="muted">
              {visualObservationCaveat(view.visual) as string}
            </Paragraph>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Category and rubric notes                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The category notes Delivery did not already print. Visual and vocal notes
 * ride along with their metric rows when those rows exist, so this section
 * carries them only when the corresponding block was omitted — the content and
 * behavioral notes have no metric block at all and always land here.
 */
export function CategoryNotesSection({
  report,
  view,
}: {
  report: ReportDTO;
  view: DeliveryView;
}) {
  const fonts = usePdfFonts();
  const notes = report.reportStructured?.category_notes;

  if (!notes) return null;
  const candidates: Array<
    [label: string, note: string | null, deferHere: boolean]
  > = [
    ["Visual & environment", notes.visual, !view.cameraRows.length],
    ["Vocal delivery", notes.vocal, !view.vocal],
    ["Content & structure", notes.content, true],
    ["Behavioral & mindset", notes.behavioral, true],
  ];
  const deferred = candidates.filter(
    (entry): entry is [string, string, boolean] =>
      Boolean(entry[1]) && entry[2],
  );

  if (!deferred.length) return null;

  return (
    <Section title="Content and category notes">
      {deferred.map(([label, note]) => (
        <View key={label}>
          <Text
            minPresenceAhead={28}
            style={{
              fontSize: 10,
              color: COLOR.blue,
              fontFamily: fonts.body,
              fontWeight: 700,
              marginBottom: SPACE.tight,
            }}
          >
            {label}
          </Text>
          <Paragraph>{cleanPdfText(note)}</Paragraph>
        </View>
      ))}
    </Section>
  );
}

export function RubricNotesSection({ report }: { report: ReportDTO }) {
  const rubricNotes = report.reportStructured?.rubric_notes ?? [];

  if (!rubricNotes.length) return null;
  const dimensions = listRubricDimensionsForSlug(report.typeSlug) ?? [];
  const labels = Object.fromEntries(
    dimensions.map((dimension) => [dimension.key, dimension.label]),
  );

  return (
    <Section title="Rubric context">
      {rubricNotes.map((note, index) => {
        const key = rubricItemKey(note.item, labels);
        const rawScore = key
          ? (report.scores?.[key] ?? null)
          : (report.scores?.[note.item] ?? null);
        // A suppressed delivery dimension must not print a stale figure here
        // when its own score card refused to.
        const suppressed =
          (key === "visual" || key === "vocal") &&
          resolveCardState(
            report.metrics.cameraMode,
            key === "visual"
              ? report.metrics.visualUnscored
              : report.metrics.vocalUnscored,
            rawScore,
          ) !== "scored";
        const score = suppressed ? null : rawScore;
        const scoreText =
          typeof score === "number" && Number.isInteger(score)
            ? ` · ${score}/5 ${SCORE_LABELS[score] ?? ""}`
            : "";

        return (
          <Bullet
            key={index}
            detail={cleanPdfText(note.note)}
            title={`${rubricItemLabel(note.item, labels)}${scoreText}`}
          />
        );
      })}
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Check-in disclosure                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The student's own answers about flagged observations. Only an affirmed
 * ("Yes") observation is repeated in an export — a denied or reclassified
 * detector result stays hidden here exactly as it does in Delivery.
 */
export function CheckInDisclosureSection({
  answers,
  visual,
}: {
  answers: CheckInAnswers | undefined;
  visual: ReportDTO["metrics"]["visual"];
}) {
  const answered = CHECK_IN_FLAG_IDS.filter((flag) => answers?.[flag]);

  if (!answered.length) return null;
  const affirmed = answered.filter((flag) => answers?.[flag]?.answer === "yes");

  return (
    <Section title="Check-in disclosure">
      <Paragraph tone="muted">
        Student check-in responses never change scores. Observations marked No
        or Something else are removed from this report.
      </Paragraph>
      {affirmed.map((flag) => {
        const entry = answers?.[flag];

        if (!entry) return null;
        const when =
          (visual ? CHECK_IN_FLAGS[flag].when(visual) : null) ??
          "during the session";

        return (
          <View key={flag}>
            <Paragraph tone="muted">
              {CHECK_IN_FLAGS[flag].question(when)}
            </Paragraph>
            <LabeledRow
              label="Student response"
              value={CHECK_IN_ANSWER_LABELS[entry.answer]}
            />
          </View>
        );
      })}
      {checkInCoaching(answers ?? {}).map((coaching, index) => (
        <Paragraph key={index} tone="muted">
          {cleanPdfText(coaching)}
        </Paragraph>
      ))}
    </Section>
  );
}
