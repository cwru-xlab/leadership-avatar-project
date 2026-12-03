"use client";

/**
 * Required buyer-profile step for the product-pitch deck mode. The profile
 * travels in the wizard's customization payload to session start and into
 * inputSnapshot only — it lets the avatar object from a real buyer
 * position (19-CONTEXT.md "Per-mode wizard inputs").
 *
 * Max length: 500 characters — a short profile, not a persona document.
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";

import { Button } from "@heroui/button";
import PasteField from "@/components/practice/steps/PasteField";
import { ArrowRight } from "lucide-react";

export const BUYER_PROFILE_MAX_LENGTH = 500;

export interface BuyerProfileValue {
  buyerProfile: string;
}

export interface BuyerProfileStepProps {
  nav: SetupStepNav;
  value: BuyerProfileValue | null;
  onChange: (next: BuyerProfileValue | null) => void;
}

export default function BuyerProfileStep({
  nav,
  value,
  onChange,
}: BuyerProfileStepProps) {
  const text = value?.buyerProfile ?? "";
  const trimmed = text.trim();
  const canAdvance = trimmed.length > 0;

  const handleChange = (raw: string) => {
    onChange(raw.trim().length > 0 ? { buyerProfile: raw } : null);
  };

  return (
    <section
      aria-labelledby="buyer-profile-heading"
      className="mx-auto max-w-3xl"
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            id="buyer-profile-heading"
          >
            Who are you pitching to?
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-muted">
          Describe the buyer&apos;s role, company type and what they care about
          — specific enough that they can object from a real position.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-white p-6 sm:p-9">
        <PasteField
          label="Buyer profile"
          hideLabel
          helper="Required."
          placeholder="e.g. Director of Ops at a 200-person logistics company, owns the budget, cares about implementation time and switching cost from their current vendor"
          maxLength={BUYER_PROFILE_MAX_LENGTH}
          minRows={3}
          maxRows={6}
          value={text}
          onValueChange={handleChange}
          influenceKind="buyer-profile"
          testId="buyer-profile-field"
        />

        <div className="mt-7 flex justify-between gap-3">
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
