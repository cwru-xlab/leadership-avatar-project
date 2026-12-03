/**
 * The vocal metrics as the evaluator reads them: the stored object plus two
 * things it cannot work out reliably on its own.
 *
 *   - `bands`: the band words the report itself shows for each component
 *     ("Slightly fast", "Variable"). Without them the narrative contradicted
 *     the statistics beside it ("volume was consistent throughout" over a
 *     "Variable · Worth attention" row).
 *   - `turns[].answer_stamp`: the [m:ss] stamp of the Candidate line each
 *     vocal turn belongs to. Turn times sit on the recorder's clock, not the
 *     transcript's, and the auto-sent opening line shifts every index by one,
 *     so the evaluator paired numbers with the wrong answers and cited a
 *     149 wpm answer as an example of fast speech.
 *
 * Pairing reuses `alignVocalTurns`, the same match the report's Moments use.
 * A turn that cannot be paired keeps `answer_stamp: null` rather than a guess.
 * Pure: no I/O, no clock.
 */
import { answerDeliveryLevel, vocalBands, type MetricBandRow } from "@/lib/metrics/bands";
import type { VocalMetrics, VocalTurnMetrics } from "@/lib/metrics/types";
import type { StructuredReport } from "@/lib/report/structured";
import { alignVocalTurns, OPENING_LINE, type StudentTurn } from "@/lib/report/moments";

function stamp(seconds: number): string {
  const elapsed = Math.max(0, Math.round(seconds));
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
}

function bandWords(rows: MetricBandRow[]): Record<string, string> {
  return Object.fromEntries(rows.map((row) => [row.label.toLowerCase().replace(/\s+/g, "_"), row.value]));
}

export function vocalMetricsForEvaluator(
  vocal: VocalMetrics,
  transcript: { startedAt: number; turns: { role: string; content: string; timestamp: number }[] } | null,
): VocalMetrics & { bands: Record<string, string> } {
  const turns = Array.isArray(vocal.turns) ? vocal.turns : [];
  let matches = new Map<number, number>();
  let answers: StudentTurn[] = [];

  if (transcript) {
    const students = transcript.turns.filter((turn) => turn.role === "user");
    const hasOpeningLine = students[0]?.content.trim() === OPENING_LINE;
    answers = students
      .slice(hasOpeningLine ? 1 : 0)
      .map((turn) => ({ content: turn.content, atSeconds: (turn.timestamp - transcript.startedAt) / 1000 }));
    const epoch = vocal.coverage?.capture_started_at_ms;
    const recordedShift = typeof epoch === "number" ? (epoch - transcript.startedAt) / 1000 : null;
    matches = alignVocalTurns(turns, answers, recordedShift)?.matches ?? new Map();
  }

  return {
    ...vocal,
    bands: bandWords(vocalBands(vocal)),
    turns: turns.map((turn) => {
      const index = matches.get(turn.turn_index);
      return {
        ...turn,
        answer_stamp: index === undefined ? null : stamp(answers[index].atSeconds),
        bands: bandWords(answerDeliveryLevel(turn).notes),
      };
    }),
  };
}

/** Band labels by the words a growth area uses for them. */
const COMPONENT_WORDS: Array<[label: string, pattern: RegExp]> = [
  ["Pace", /\b(pace|pacing|speed|speech rate|words per minute|wpm|fast|slow|rushed)\b/i],
  ["Filler words", /\bfillers?\b/i],
  ["Pauses", /\bpaus/i],
  ["Volume", /\b(volume|loud|quiet)/i],
];

/**
 * Drops a delivery growth area's timecode when the answer at that stamp was
 * on target for what the area is about. The prompt asks for this, and gpt-4.1
 * still cited a measured, filler-free answer as an example of fast,
 * filler-heavy speech in every run of the 2026-12-03 sample session.
 *
 * The components an area discusses are read off its title and detail; one
 * that names none is checked against all four. Only `dimension: "vocal"`
 * items and stamps of paired turns are touched, so content and behavioral
 * timecodes stand as written. Reads the fields `vocalMetricsForEvaluator`
 * adds; on plain stored metrics it does nothing.
 */
export function trimOnTargetVocalTimecodes(
  report: StructuredReport,
  vocal: VocalMetrics | null,
): StructuredReport {
  const turns = (vocal?.turns ?? []) as Array<VocalTurnMetrics & { answer_stamp?: string | null }>;
  const offTargetByStamp = new Map<string, Set<string>>();
  for (const turn of turns) {
    if (!turn.answer_stamp) continue;
    const off = answerDeliveryLevel(turn).notes.filter((note) => note.offTarget).map((note) => note.label);
    offTargetByStamp.set(turn.answer_stamp, new Set(off));
  }
  if (offTargetByStamp.size === 0) return report;

  return {
    ...report,
    growth_areas: report.growth_areas.map((area) => {
      if (area.dimension !== "vocal") return area;
      const text = `${area.title} ${area.detail}`;
      const named = COMPONENT_WORDS.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
      const about = named.length > 0 ? named : COMPONENT_WORDS.map(([label]) => label);
      return {
        ...area,
        timecodes: area.timecodes.filter((code) => {
          const off = offTargetByStamp.get(code);
          return !off || about.some((label) => off.has(label));
        }),
      };
    }),
  };
}
