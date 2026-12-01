"use client";

/**
 * Required audience + takeaway step for the deck-led-talk mode. The
 * takeaway is private — the audience avatar is never told it, and the
 * report compares it to what actually landed, matching how
 * NetworkingGoalStep frames its hidden goal (19-CONTEXT.md "Per-mode
 * wizard inputs").
 *
 * Audience max length: 300 characters (short free text).
 * Takeaway max length: 200 characters — tight enough to force one point.
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";

import { Button } from "@heroui/button";
import { ArrowRight } from "lucide-react";
import PasteField from "@/components/practice/steps/PasteField";
import { HIDDEN_FIELD_NOTES } from "@/lib/practice/influence-kinds";
import { useState } from "react";

export const TALK_AUDIENCE_MAX_LENGTH = 300;
export const TALK_TAKEAWAY_MAX_LENGTH = 200;

export interface TalkAudienceValue {
  talkAudience: string;
  talkTakeaway: string;
}

export interface TalkAudienceStepProps {
  nav: SetupStepNav;
  value: TalkAudienceValue | null;
  onChange: (next: TalkAudienceValue | null) => void;
}

export default function TalkAudienceStep({
  nav,
  value,
  onChange,
}: TalkAudienceStepProps) {
  const [audience, setAudience] = useState(() => value?.talkAudience ?? "");
  const [takeaway, setTakeaway] = useState(() => value?.talkTakeaway ?? "");
  const [attempted, setAttempted] = useState(false);

  const audienceOk = audience.trim().length > 0;
  const takeawayOk = takeaway.trim().length > 0;
  const canAdvance = audienceOk && takeawayOk;

  const syncOrClear = (nextAudience: string, nextTakeaway: string) => {
    if (nextAudience.trim().length > 0 && nextTakeaway.trim().length > 0) {
      onChange({ talkAudience: nextAudience, talkTakeaway: nextTakeaway });
    } else {
      onChange(null);
    }
  };

  const handleAudienceChange = (raw: string) => {
    setAudience(raw);
    syncOrClear(raw, takeaway);
  };

  const handleTakeawayChange = (raw: string) => {
    setTakeaway(raw);
    syncOrClear(audience, raw);
  };

  const commitAndAdvance = () => {
    if (!canAdvance) {
      setAttempted(true);

      return;
    }
    onChange({ talkAudience: audience, talkTakeaway: takeaway });
    nav.goNext();
  };

  return (
    <section
      aria-labelledby="talk-audience-heading"
      className="mx-auto max-w-3xl"
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            id="talk-audience-heading"
          >
            Who&apos;s in the room, and what&apos;s your one point?
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-muted">
          Describe the audience, then name the single thing you want them to
          leave with.{" "}
          <span className="font-medium text-ink">
            The audience will not be told your takeaway.
          </span>{" "}
          The report compares it to what they actually left with.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-white p-6 sm:p-9">
        <div className="grid gap-6">
          <PasteField
            label="Who is in the room"
            helper="Required. A short description of the audience."
            placeholder="e.g. mid-level engineers and their managers at an internal tech conference"
            maxLength={TALK_AUDIENCE_MAX_LENGTH}
            minRows={2}
            maxRows={3}
            value={audience}
            onValueChange={handleAudienceChange}
            influenceKind="talk-audience"
            error={attempted && !audienceOk ? "Describe who is listening." : undefined}
            testId="talk-audience-field"
          />

          <PasteField
            label="The one thing they should leave with"
            helper="Required. One sentence, one point."
            placeholder="e.g. that our new API cuts their integration time in half"
            maxLength={TALK_TAKEAWAY_MAX_LENGTH}
            minRows={1}
            maxRows={2}
            value={takeaway}
            onValueChange={handleTakeawayChange}
            hiddenNote={HIDDEN_FIELD_NOTES["talk-takeaway"]}
            error={attempted && !takeawayOk ? "Keep it to one sentence, one point." : undefined}
            testId="talk-takeaway-field"
          />
        </div>

        <div className="mt-8 flex flex-wrap justify-between gap-3 border-t border-line pt-6">
          <Button
            variant="light"
            onPress={() => {
              syncOrClear(audience, takeaway);
              nav.goBack();
            }}
          >
            Back
          </Button>
          <Button
            color="primary"
            endContent={<ArrowRight size={17} />}
            // Visibly and programmatically disabled until valid, like the
            // other setup steps (UAT K-3).
            isDisabled={!canAdvance}
            onPress={commitAndAdvance}
          >
            Continue
          </Button>
        </div>
      </div>
    </section>
  );
}
