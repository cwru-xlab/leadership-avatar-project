"use client";

/**
 * Required networking goal step. The goal travels in the wizard's
 * customization payload to session start and into inputSnapshot only —
 * the avatar never sees it (16-CONTEXT.md).
 *
 * Length cap: 300 characters (chosen for a short typed ask; recorded in
 * 16-08-SUMMARY.md).
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";

import { Button } from "@heroui/button";
import { HIDDEN_FIELD_NOTES } from "@/lib/practice/influence-kinds";
import PasteField from "@/components/practice/steps/PasteField";
import { ArrowRight } from "lucide-react";

/** Modest cap for a short typed ask — see 16-08-SUMMARY.md. */
export const NETWORKING_GOAL_MAX_LENGTH = 300;

export interface NetworkingGoalStepProps {
  nav: SetupStepNav;
  goal: string;
  onChange: (goal: string) => void;
}

export default function NetworkingGoalStep({
  nav,
  goal,
  onChange,
}: NetworkingGoalStepProps) {
  const trimmed = goal.trim();
  const canAdvance = trimmed.length > 0;

  return (
    <section
      aria-labelledby="networking-goal-heading"
      className="mx-auto max-w-3xl"
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            id="networking-goal-heading"
          >
            What do you want from this conversation?
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-muted">
          One short goal — for example, a referral, a chance to shadow, or
          advice on getting into their field.{" "}
          <span className="font-medium text-ink">
            The person you are practicing with will not be told this.
          </span>{" "}
          That is the exercise: you have to steer there yourself.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-white p-6 sm:p-9">
        <PasteField
          label="Your networking goal"
          hideLabel
          helper="Required."
          placeholder="e.g. a chance to shadow in their clinic"
          maxLength={NETWORKING_GOAL_MAX_LENGTH}
          minRows={2}
          maxRows={4}
          value={goal}
          onValueChange={onChange}
          hiddenNote={HIDDEN_FIELD_NOTES["networking-goal"]}
          testId="networking-goal-field"
        />

        <div className="mt-7 flex justify-end gap-3">
          <Button variant="flat" onPress={nav.goBack}>
            Back
          </Button>
          <Button
            color="primary"
            endContent={<ArrowRight size={17} />}
            isDisabled={!canAdvance}
            size="lg"
            onPress={nav.goNext}
          >
            Continue
          </Button>
        </div>
      </div>
    </section>
  );
}
