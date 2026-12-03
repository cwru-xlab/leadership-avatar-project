"use client";

/**
 * The one free-text input for every practice customization (#119).
 *
 * Before this, the eight setup inputs (real interviewer, job posting, pitch
 * subject, use of funds, buyer profile, talk audience/takeaway, networking
 * goal/person) used four different box styles, three save-button styles and
 * counters in different places, and nothing told the student how much their
 * text would change the conversation.
 *
 * One treatment (design system "Inputs and errors"): label above at 13px
 * semibold, optional one-line helper, a white box with a 1px Dark Blue 30%
 * border and the True Blue focus ring, the count bottom-right, and a Copper
 * warning when a paste was cut at the limit (HeroUI's maxLength trims a long
 * paste silently).
 *
 * Influence, two honest forms:
 *   - `influenceKind`: a live preview of what the avatar will likely focus on,
 *     extracted from the student's own text (/api/practice/influence-preview).
 *     Model-written, so it carries the Violet "AI" label.
 *   - `hiddenNote`: for fields the avatar never sees (networking goal, talk
 *     takeaway), a fixed line saying so. Never a preview: it would be false.
 */

import { Textarea } from "@heroui/input";
import { Sparkles, EyeOff, CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { MIN_PREVIEW_CHARS, type InfluenceKind } from "@/lib/practice/influence-kinds";

export interface PasteFieldProps {
  label: string;
  /** Visible label, or screen-reader only when the step heading already names the field. */
  hideLabel?: boolean;
  helper?: ReactNode;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  maxLength: number;
  minRows?: number;
  maxRows?: number;
  isDisabled?: boolean;
  /** Live "what the avatar will use" preview (#119). */
  influenceKind?: InfluenceKind;
  /** Fixed note for fields the avatar never sees. */
  hiddenNote?: string;
  /** Extra content under the box, left of the count (e.g. a Build persona button row). */
  footer?: ReactNode;
  autoFocus?: boolean;
  testId?: string;
  /** Validation message (Copper, says how to fix it). */
  error?: string;
}

const PREVIEW_DEBOUNCE_MS = 1200;

function useInfluencePreview(kind: InfluenceKind | undefined, text: string) {
  const [state, setState] = useState<{ headline: string; focus: string[] } | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!kind) return;
    const trimmed = text.trim();
    if (trimmed.length < MIN_PREVIEW_CHARS) {
      setState(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/practice/influence-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, text: trimmed }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { headline?: string; focus?: string[] };
        setState(
          data.headline && Array.isArray(data.focus) && data.focus.length
            ? { headline: data.headline, focus: data.focus }
            : null,
        );
      } catch {
        // A preview is a nicety: on failure show nothing rather than an error.
        if (!controller.signal.aborted) setState(null);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [kind, text]);
  return { preview: state, loading };
}

export default function PasteField({
  label,
  hideLabel = false,
  helper,
  value,
  onValueChange,
  placeholder,
  maxLength,
  minRows = 3,
  maxRows = 12,
  isDisabled,
  influenceKind,
  hiddenNote,
  footer,
  autoFocus,
  testId,
  error,
}: PasteFieldProps) {
  const id = useId();
  const helperId = `${id}-helper`;
  const [truncated, setTruncated] = useState(false);
  const pastedLengthRef = useRef<number | null>(null);
  const { preview, loading } = useInfluencePreview(influenceKind, value);

  const handleChange = (next: string) => {
    const pasted = pastedLengthRef.current;
    pastedLengthRef.current = null;
    if (next.length > maxLength) {
      setTruncated(true);
      onValueChange(next.slice(0, maxLength));
      return;
    }
    if (pasted !== null && value.length + pasted > maxLength) setTruncated(true);
    else if (next.length < maxLength) setTruncated(false);
    onValueChange(next);
  };

  const nearLimit = value.length >= maxLength * 0.9;

  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex flex-col gap-1">
        {/* HeroUI generates its own id for the inner <textarea>, so htmlFor
            cannot reach it; the textarea names itself via aria-labelledby. */}
        <label
          id={`${id}-label`}
          htmlFor={id}
          className={hideLabel ? "sr-only" : "text-[13px] font-semibold leading-[1.3] text-ink"}
        >
          {label}
        </label>
        {helper ? (
          <p id={helperId} className="max-w-[65ch] text-[13px] leading-5 text-muted">
            {helper}
          </p>
        ) : null}
      </div>

      <Textarea
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={[helper ? helperId : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined}
        aria-invalid={error ? true : undefined}
        autoFocus={autoFocus}
        variant="bordered"
        radius="sm"
        minRows={minRows}
        maxRows={maxRows}
        placeholder={placeholder}
        value={value}
        isDisabled={isDisabled}
        onPaste={(event) => {
          pastedLengthRef.current = event.clipboardData.getData("text").length;
        }}
        onValueChange={handleChange}
        classNames={{
          inputWrapper:
            "bg-white border-1 border-ink/30 shadow-none data-[hover=true]:border-ink/45 group-data-[focus=true]:border-true-blue group-data-[focus=true]:ring-[3px] group-data-[focus=true]:ring-true-blue/20",
          input: "text-[15px] leading-6 text-ink placeholder:text-muted",
        }}
      />

      <div className="flex min-h-5 items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {error ? (
            <p id={`${id}-error`} className="text-[13px] text-copper-deep" role="alert">
              {error}
            </p>
          ) : null}
          {truncated ? (
            <p className="flex items-center gap-1.5 text-[13px] text-copper-deep" role="status">
              <CircleAlert size={14} aria-hidden="true" />
              Your paste was cut at {maxLength.toLocaleString()} characters. Trim it to the most relevant part.
            </p>
          ) : null}
          {footer}
        </div>
        <span
          className={`shrink-0 text-xs tabular-nums ${nearLimit ? "text-copper-deep" : "text-muted"}`}
          aria-live={nearLimit ? "polite" : undefined}
        >
          {value.length.toLocaleString()} / {maxLength.toLocaleString()}
        </span>
      </div>

      {hiddenNote ? (
        <p className="flex items-start gap-2 text-[13px] leading-5 text-muted" data-testid="hidden-note">
          <EyeOff size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          {hiddenNote}
        </p>
      ) : null}

      {influenceKind && (loading || preview) ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-line bg-canvas px-3 py-3"
          aria-live="polite"
          data-testid="influence-preview"
        >
          <div className="flex items-center gap-2">
            <span className="rounded-sm bg-ai/10 px-2 py-0.5 text-xs font-semibold text-ai">AI preview</span>
            <span className="text-[13px] font-semibold text-ink">
              {preview?.headline ?? "Reading what you wrote…"}
            </span>
          </div>
          {preview ? (
            <ul className="flex flex-wrap gap-2">
              {preview.focus.map((item) => (
                <li
                  key={item}
                  className="flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 text-[13px] text-ink"
                >
                  <Sparkles size={12} className="text-ai" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
