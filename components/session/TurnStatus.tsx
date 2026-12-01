"use client";

/**
 * Turn-state strip for live avatar sessions (#123, focus-group feedback).
 *
 * Students could not tell whether they were being recorded, had submitted, or
 * were waiting: some forgot to press record, some "bombed" the first question
 * checking it worked, and some read the silence as a frozen session. This
 * strip names the current turn in plain words and, while recording, shows the
 * raw microphone level so the student can see their voice is being picked up.
 *
 * REQ-85 boundary: the level bars are raw input loudness only. They are not an
 * engagement, delivery or score meter, and nothing here is stored or graded.
 */

import { type MutableRefObject, type RefObject, useEffect, useRef, useState } from "react";
import { Spinner } from "@heroui/spinner";
import { Mic, Volume2, Check, Loader2, CircleStop } from "lucide-react";

export type TurnState =
  | "ended"
  | "connecting"
  | "speaking"
  | "your-turn"
  | "recording"
  | "submitted"
  | "preparing";

export function deriveTurnState({
  ended = false,
  avatarReady,
  isRecording,
  isTranscribing,
  isPreparing,
  avatarTalking,
}: {
  /** The session is over (walk-out, length reached, or ended by the student). */
  ended?: boolean;
  avatarReady: boolean;
  isRecording: boolean;
  isTranscribing: boolean;
  /** A reply is in flight (sending, awaiting, or streaming text). */
  isPreparing: boolean;
  avatarTalking: boolean;
}): TurnState {
  if (ended) return "ended";
  if (!avatarReady) return "connecting";
  if (isRecording) return "recording";
  if (isTranscribing) return "submitted";
  if (isPreparing) return "preparing";
  if (avatarTalking) return "speaking";
  return "your-turn";
}

/** Longer than any real interviewer turn; past this, "speaking" is treated as stale. */
const MAX_SPEAKING_MS = 75_000;

/**
 * Tracks whether the avatar is mid-utterance by polling the imperative
 * `isTalking()` the avatar ref already exposes. Polling keeps the avatar
 * component untouched; state changes only when the value flips.
 */
export function useAvatarTalking(
  avatarRef: RefObject<{ isTalking: () => boolean } | null>,
  enabled: boolean,
): boolean {
  const [talking, setTalking] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setTalking(false);
      return;
    }
    let talkingSince = 0;
    const id = window.setInterval(() => {
      const raw = avatarRef.current?.isTalking() ?? false;
      const now = Date.now();
      if (!raw) talkingSince = 0;
      else if (!talkingSince) talkingSince = now;
      // A dropped provider connection can leave "talking" stuck on (no
      // speak-ended event). Never tell the student to wait longer than any
      // real turn takes; fall back to "your turn".
      const next = raw && now - talkingSince < MAX_SPEAKING_MS;
      setTalking((prev) => (prev === next ? prev : next));
    }, 200);
    return () => window.clearInterval(id);
  }, [avatarRef, enabled]);
  return talking;
}

const BAR_COUNT = 5;

/** Five bars driven by the raw mic RMS on animation frames (no React state). */
export function MicLevelBars({ levelRef }: { levelRef: MutableRefObject<number> }) {
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);
  useEffect(() => {
    let frame = 0;
    let smoothed = 0;
    const tick = () => {
      // Speech RMS sits roughly 0.01–0.2; a sqrt curve makes quiet voices visible.
      const raw = Math.min(1, Math.sqrt(levelRef.current / 0.18));
      smoothed = smoothed * 0.6 + raw * 0.4;
      barsRef.current.forEach((bar, i) => {
        if (!bar) return;
        const centre = 1 - Math.abs(i - (BAR_COUNT - 1) / 2) / BAR_COUNT;
        const h = 0.18 + 0.82 * Math.min(1, smoothed * (0.6 + centre * 0.7));
        bar.style.transform = `scaleY(${h.toFixed(3)})`;
      });
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [levelRef]);
  return (
    <span className="flex h-4 items-center gap-[3px]" aria-hidden="true" data-testid="mic-level-bars">
      {Array.from({ length: BAR_COUNT }, (_, i) => (
        <span
          key={i}
          ref={(el) => {
            barsRef.current[i] = el;
          }}
          className="block h-4 w-[3px] origin-center rounded-full bg-white transition-transform duration-75"
          style={{ transform: "scaleY(0.18)" }}
        />
      ))}
    </span>
  );
}

export type TurnCopy = { title: string; hint?: string };

const COPY: Record<TurnState, TurnCopy> = {
  ended: { title: "The interview has ended", hint: "Your report is being prepared." },
  connecting: { title: "Connecting to your interviewer…" },
  speaking: { title: "is speaking", hint: "Tap the mic when you're ready to answer." },
  "your-turn": { title: "Your turn", hint: "Tap the mic to answer, or type below." },
  recording: { title: "Recording", hint: "Tap the mic again to send your answer." },
  submitted: { title: "Answer submitted", hint: "Turning your answer into text…" },
  preparing: { title: "Preparing the next question…" },
};

export function TurnStatusStrip({
  state,
  speakerName,
  levelRef,
  waitSeconds,
  copyOverrides,
}: {
  state: TurnState;
  /** Per-screen wording (e.g. drills: "Tap the mic again when you're done"). */
  copyOverrides?: Partial<Record<TurnState, TurnCopy>>;
  speakerName: string;
  levelRef?: MutableRefObject<number>;
  /** Seconds spent waiting on the reply; shown beside "Preparing…" once > 0. */
  waitSeconds?: number;
}) {
  const copy = copyOverrides?.[state] ?? COPY[state];
  const title = state === "speaking" ? `${speakerName.trim() || "Your interviewer"} ${copy.title}` : copy.title;

  const tone =
    state === "recording"
      ? "border-level-4 bg-level-4/30 text-white"
      : state === "your-turn"
        ? "border-light-blue/70 bg-cwru-blue/60 text-white"
        : "border-white/10 bg-white/[0.04] text-light-blue";

  const icon =
    state === "recording" ? (
      <span className="relative flex h-2.5 w-2.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-level-4 opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-level-4" />
      </span>
    ) : state === "your-turn" ? (
      <Mic size={16} aria-hidden="true" />
    ) : state === "speaking" ? (
      <Volume2 size={16} className="animate-pulse motion-reduce:animate-none" aria-hidden="true" />
    ) : state === "submitted" ? (
      <Check size={16} aria-hidden="true" />
    ) : state === "preparing" ? (
      <Spinner size="sm" color="primary" aria-hidden="true" />
    ) : state === "ended" ? (
      <CircleStop size={16} aria-hidden="true" />
    ) : (
      <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
    );

  return (
    <div
      role="status"
      aria-live="polite"
      data-turn-state={state}
      data-testid="turn-status"
      className={`mb-2 flex min-h-10 items-center gap-3 rounded-xl border px-3 py-2 transition-colors sm:mb-3 sm:min-h-12 sm:px-4 sm:py-2.5 ${tone}`}
    >
      <span className="flex w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold leading-5">{title}</span>
        {copy.hint ? <span className="hidden text-xs leading-4 text-light-blue sm:block">{copy.hint}</span> : null}
      </span>
      {state === "recording" && levelRef ? <MicLevelBars levelRef={levelRef} /> : null}
      {state === "preparing" && waitSeconds != null && waitSeconds > 0 ? (
        <span className="shrink-0 text-xs tabular-nums text-light-blue" aria-hidden="true" data-testid="turn-wait">
          {Math.floor(waitSeconds / 60)}:{String(waitSeconds % 60).padStart(2, "0")}
        </span>
      ) : null}
    </div>
  );
}
