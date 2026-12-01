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
        // The visible chip is small; the ::before extends the hit area to 44px tall.
        "relative inline-flex shrink-0 items-center gap-1 rounded text-[12.5px] font-semibold leading-none text-link",
        "before:absolute before:-inset-x-1 before:-inset-y-3.5 before:content-['']",
        "outline-none transition-colors duration-150 ease-out hover:text-cwru-blue hover:underline",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-true-blue",
      )}
      type="button"
      onClick={() => setOpen((value) => !value)}
    >
      <Info aria-hidden size={13} strokeWidth={2} />
      <span>
        How it&apos;s measured<span className="sr-only"> for {label}</span>
      </span>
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
