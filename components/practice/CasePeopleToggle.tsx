"use client";

/**
 * #126: hide/show the "People in this case" list beside the case-study avatar,
 * so the conversation can take the full width. Session-only: every visit
 * opens with the list shown. While hidden, a slim rail keeps the way back
 * (and, through it, Save & exit / I'm finished) one click away.
 */

import { Button } from "@heroui/button";
import { Tooltip } from "@heroui/tooltip";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

export function CasePeopleToggle({
  hidden,
  onToggle,
}: {
  hidden: boolean;
  onToggle: () => void;
}) {
  const text = hidden ? "Show people in this case" : "Hide people in this case";
  return (
    <Tooltip content={text}>
      <Button
        isIconOnly
        size="sm"
        variant="light"
        aria-label={text}
        aria-pressed={hidden}
        data-testid="side-pane-toggle"
        className="text-ink"
        onPress={onToggle}
      >
        {hidden ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
      </Button>
    </Tooltip>
  );
}

/** The collapsed state: a slim rail holding only the show button. */
export function CasePeopleRail({ onShow }: { onShow: () => void }) {
  return (
    <div className="flex shrink-0 flex-col items-center gap-2" data-testid="case-people-rail">
      <CasePeopleToggle hidden onToggle={onShow} />
    </div>
  );
}
