"use client";

/**
 * Plain-language "what happens to my data" note (issue #127), shown before
 * any capture (camera step, device check) and at resume / job-posting upload.
 *
 * Level 1 is one short line; the full list sits behind "What's saved"
 * (progressive disclosure). Every line is checked against the code, so change
 * it only alongside the behaviour it describes:
 * - Video: frames are analysed in the browser (`lib/metrics/visual-capture*`);
 *   only numbers reach the server (`lib/metrics/ingest.ts` rejects media).
 * - Voice: each answer's audio is posted for AI transcription and word timing
 *   (`/api/audio/transcribe`, `/api/audio/word-metrics`); neither route saves
 *   the audio.
 * - Transcript, scores and resume / posting text are saved with the report
 *   (S3 transcript + `InteractionReport`), which the report, study plans and
 *   re-scoring read later. The uploaded file itself is also kept.
 * - Reports are read with `where: { id, userId }` only — no professor view.
 * Product decisions (2026-11-30): no vendor names ("processed by AI"), "only
 * you" for visibility, no retention period promised.
 */

import { ChevronDown, ShieldCheck } from "lucide-react";

type Variant = "session" | "resume" | "posting";

const SESSION_ITEMS: { label: string; body: string }[] = [
  {
    label: "Video",
    body: "Analyzed in your browser to measure delivery. It is never recorded or uploaded.",
  },
  {
    label: "Voice",
    body: "Each answer is transcribed by AI. The audio itself isn't saved.",
  },
  {
    label: "Transcript and scores",
    body: "Saved with your report so you can review it later.",
  },
  {
    label: "Who can see it",
    body: "Only you can see your reports.",
  },
  {
    label: "Camera off",
    body: "Always an option. Your answers are still transcribed; nothing visual is measured.",
  },
];

function uploadItems(kind: "resume" | "posting"): { label: string; body: string }[] {
  return [
    {
      label: "How it's used",
      body:
        kind === "resume"
          ? "Processed by AI so your interviewer can ask about your experience."
          : "Processed by AI so your interviewer can ground role questions in it.",
    },
    {
      label: "What's kept",
      body: "What you add is saved to your account, with the report for this practice.",
    },
    { label: "Who can see it", body: "Only you. It's never shown to other students." },
    {
      label: "It's optional",
      body:
        kind === "resume"
          ? "Skip it and your interviewer asks general questions instead."
          : "Skip it and your interviewer uses the role and industry you picked.",
    },
  ];
}

export default function YourDataNote({
  variant = "session",
  tone = "light",
  className = "",
}: {
  variant?: Variant;
  /** "dark" for use on the Stage surface. */
  tone?: "light" | "dark";
  className?: string;
}) {
  const items = variant === "session" ? SESSION_ITEMS : uploadItems(variant);
  const summary =
    variant === "session"
      ? "Video stays on your device. Only you see your reports."
      : "Private to you. Never shown to other students.";
  const dark = tone === "dark";

  return (
    <details className={`group text-[13.5px] leading-5 ${className}`} data-testid="your-data-note">
      <summary
        className={`inline-flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 rounded-md [&::-webkit-details-marker]:hidden ${dark ? "text-white/80" : "text-muted"}`}
      >
        <ShieldCheck aria-hidden size={16} className={dark ? "text-light-blue" : "text-level-4"} />
        <span>{summary}</span>
        <span className={`inline-flex items-center gap-1 font-semibold ${dark ? "text-white" : "text-link"}`}>
          What&apos;s saved
          <ChevronDown aria-hidden size={14} className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" />
        </span>
      </summary>
      <dl
        className={`mt-2 grid gap-2 rounded-lg border p-4 ${dark ? "border-white/15 bg-white/[0.06] text-white" : "border-line bg-canvas text-ink"}`}
      >
        {items.map(({ label, body }) => (
          <div key={label} className="grid gap-0.5 sm:grid-cols-[150px_1fr] sm:gap-3">
            <dt className="font-semibold">{label}</dt>
            <dd className={dark ? "text-white/80" : "text-muted"}>{body}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
