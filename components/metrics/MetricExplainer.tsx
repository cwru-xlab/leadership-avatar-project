"use client";

/**
 * The inline "How it's measured" expander for one delivery metric (issue #125,
 * option A). Collapsed by default — progressive disclosure — and a real
 * `<button aria-expanded aria-controls>` so it works by keyboard, touch on the
 * kiosk and screen reader alike. The copy itself lives in
 * `lib/metrics/explanations.ts`; this file only renders it.
 *
 * Split into a trigger and a panel (via `useMetricExplainer`) because every
 * surface places them differently: the trigger sits beside the label, the
 * panel spans the full row underneath it.
 */
import { useId, useState } from "react";
import clsx from "clsx";
import { Info } from "lucide-react";

import { metricExplanation } from "@/lib/metrics/explanations";

export function useMetricExplainer(label: string) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const text = metricExplanation(label);
  if (!text) return { trigger: null, panel: null, open: false };

  const panelId = `${id}-how`;
  const trigger = (
    <button
      aria-controls={panelId}
      aria-expanded={open}
      className={clsx(
        // Icon only, so a list of rows doesn't repeat the same words on every
        // line. The ::before extends the 16px icon to a 44px hit area; the
        // accessible name stays the full phrase via the sr-only text.
        "relative inline-flex shrink-0 items-center self-center rounded-full",
        "before:absolute before:-inset-[14px] before:content-['']",
        "outline-none transition-colors duration-150 ease-out hover:text-link",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-true-blue",
        open ? "text-link" : "text-muted",
      )}
      title="How it's measured"
      type="button"
      onClick={() => setOpen((value) => !value)}
    >
      <Info aria-hidden size={15} strokeWidth={1.75} />
      <span className="sr-only">How it&apos;s measured for {label}</span>
    </button>
  );

  // Always mounted so `aria-controls` points at a real element; `hidden` keeps
  // it out of view and out of the accessibility tree until opened.
  const panel = (
    <p
      hidden={!open}
      className="max-w-[65ch] rounded-md bg-canvas px-3 py-2 text-[13px] font-normal leading-[1.45] text-muted"
      id={panelId}
    >
      {text}
    </p>
  );

  return { trigger, panel, open };
}
