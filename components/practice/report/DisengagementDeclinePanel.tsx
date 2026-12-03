import type { DisengagementCause } from "@/lib/engine/disengagement";

import { formatTimecode } from "@/lib/metrics/bands";
import { asDisengagementDeclineRecord, type ReportDTO } from "@/lib/report/dto";

const CAUSE_LABELS: Record<DisengagementCause, string> = {
  budget_pressure: "the session was running long",
  turn_count_pressure: "the exchange had extended across many turns",
  repeated_response: "a response repeated earlier points",
  short_response_streak: "several responses were very short",
  no_common_ground: "no shared relevance had been established",
  hostility: "the exchange turned personal",
  severe_content:
    "a remark crossed a line the character would not continue past",
  position_unacknowledged: "the other person's position was never acknowledged",
  stonewalling: "the other person stopped engaging with what was said",
  // quick-007. Observable and non-interpretive, like every label above: it
  // describes what happened in the transcript, not the candidate's ability.
  // "could not answer" would be a judgment the panel has no standing to make
  // — the deterministic detector only sees that no answer was given.
  non_answer: "questions were repeatedly left unanswered",
};

export interface DisengagementDeclinePanelProps {
  report: ReportDTO;
}

/**
 * Proof-backed, session-clock evidence for a pitch walk-out. This renders only
 * the engine's closed observable causes; it never interprets avatar intent or
 * relies on evaluator prose.
 */
export function DisengagementDeclinePanel({
  report,
}: DisengagementDeclinePanelProps) {
  const decline = asDisengagementDeclineRecord(
    report.outcome?.disengagementDecline,
  );

  if (!decline) return null;

  return (
    <section
      className="rounded-xl border border-line bg-white px-5 py-4 text-ink"
      data-testid="disengagement-decline-panel"
    >
      <h2 className="font-display font-medium text-xl leading-snug">
        Observable signals before the conversation ended
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-ink">
        These session-clock moments show the interaction signals that led to the
        early end. They describe what happened in the exchange, not the
        listener&apos;s private state.
      </p>
      <ol className="mt-4 space-y-3">
        {decline.episodes.map((episode, index) => (
          <li
            key={`${episode.kind}-${episode.start_s}-${episode.end_s}-${index}`}
            className="font-display text-base italic leading-relaxed text-ink"
          >
            <span className="font-mono tabular-nums text-ink">
              {formatTimecode(episode.start_s)}–{formatTimecode(episode.end_s)}
            </span>{" "}
            — {episode.causes.map((cause) => CAUSE_LABELS[cause]).join("; ")}.
          </li>
        ))}
      </ol>
    </section>
  );
}

export { CAUSE_LABELS as DISENGAGEMENT_CAUSE_LABELS };
