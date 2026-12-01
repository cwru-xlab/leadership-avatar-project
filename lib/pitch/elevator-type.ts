/**
 * The pitch-elevator InteractionTypeConfig record.
 *
 * One config record plus prompts — no route, no evaluator module, no report
 * page. Adding this type is the registry entry in lib/engine/registry.ts and
 * nowhere else (REQ-60).
 */

import type { InteractionTypeConfig } from "@/lib/engine/types";
import {
  ELEVATOR_EVALUATOR_PROMPT,
  buildElevatorEvaluationContext,
  buildElevatorSystemPrompt,
} from "@/lib/pitch/elevator-prompts";
import { applyEarlyEndCap } from "@/lib/pitch/score-caps";

/** Tuned only through recorded Phase 18 calibration evidence. */
export const ELEVATOR_DISENGAGEMENT_THRESHOLD = 0.5;

export const PITCH_ELEVATOR_TYPE: InteractionTypeConfig = {
  slug: "pitch-elevator",
  name: "Elevator Pitch",
  description:
    "Practice a 30–60 second spoken pitch to a specific listener, discover what they care about, and earn follow-ups — or a polite early exit.",
  // Two extras only. Delivery is already covered by the shared `vocal`
  // dimension and structure by `content`; a third extra for either would
  // duplicate a shared dimension, which resolve.ts rejects.
  extraRubricDimensions: [
    {
      key: "discovery_tailoring",
      label: "Listener discovery & tailoring",
      description:
        "Did the student learn something specific about this listener before pitching, and did the pitch then speak to that person's interests and priorities. 1: pitched a generic pitch with no discovery. 5: found common ground and tailored the ask to what this listener actually cares about.",
    },
    {
      key: "concision",
      label: "Concision",
      description:
        "Did the pitch land the essential information inside roughly 30-60 seconds and leave room for follow-up. 1: consumed the whole encounter without a clear ask. 5: crisp, complete, and left space for dialogue.",
    },
  ],
  prompts: {
    liveSystemPrompt: buildElevatorSystemPrompt,
    evaluatorPrompt: ELEVATOR_EVALUATOR_PROMPT,
    buildEvaluationContext: buildElevatorEvaluationContext,
    // No buildEvaluationImages — there is no document in this sublayer.
  },
  // CONTEXT.md: follow-ups are open-ended with no fixed count and no fixed
  // duration. A number here would contradict that.
  limits: {
    targetMinutes: null,
    targetQuestionCount: null,
  },
  terminationPolicy: {
    studentMayEnd: true,
    avatarMayEnd: true,
    avatarEndReasons: [
      "pitch_too_long",
      "no_common_ground",
      "unclear_ask",
      "lost_interest",
      // Appended, never reordered (quick-007). The distinct conduct reason,
      // so a pitch ended by abuse is queryably different from one ended by
      // boredom — `lost_interest` is the wrong label for an attack. Reused
      // verbatim from difficult-conversation and the three behavioural
      // interview presets so conduct groups across interaction types.
      // Reporting-layer only: the listener still leaves IN CHARACTER, and
      // nothing in the session shell branches on it to break frame.
      "offensive_content",
    ],
    // NO FLOOR (user decision, 2026-10-15). This previously read
    // `{ minAssistantTurns: 2 }` — the avatar's reply to the pitch plus one
    // further exchange — to guarantee every session had gradeable material
    // (CONTEXT.md: "the pitch plus at least one exchange").
    //
    // That guarantee is deliberately given up here: in an elevator pitch the
    // listener walking away early IS the lesson, and holding them in the
    // conversation for a turn they have already checked out of teaches the
    // opposite. A session can now end as soon as derived disengagement
    // crosses ELEVATOR_DISENGAGEMENT_THRESHOLD, including on the first
    // assistant turn.
    //
    // This is NOT a weakening of the engine's authority. Gate 4 in
    // `resolveTermination` is untouched: the walk-out still requires a
    // derived, engine-owned disengagement value at or above the threshold,
    // so the model cannot talk its way out early on its own say-so. Only the
    // turn-count minimum is gone.
    //
    // Phase 18 Success Criterion 5 ("a walk-out can never fire before a
    // type's avatarEndFloor minimum turns") is unaffected in its own terms —
    // it governs types that DECLARE a floor, and this type no longer does.
    // The deck family and difficult-conversation keep their four-turn floors.
    avatarEndFloor: null,
    disengagementThreshold: ELEVATOR_DISENGAGEMENT_THRESHOLD,
    /**
     * quick-007 — FIXING A REAL DEFECT, not tuning.
     *
     * This type declared no profile, so it inherited
     * DEFAULT_DISENGAGEMENT_WEIGHTS, where every Phase 20 cause is 0. The
     * measured consequence: FOUR turns of sustained verbal abuse at the
     * listener scored 0.450 with dominant causes
     * [repeated_response, no_common_ground] — the SAME 0.450 as four turns
     * of bland, inoffensive chatter, and under the 0.5 threshold, so neither
     * ended. Hostility was not merely underweighted, it was invisible: only
     * severe content (through its threshold lift) could end a pitch, so a
     * listener could be called incompetent and pathetic and would stand
     * there taking it.
     *
     * `budgetPressure: 0` — DEAD TERM, redistributed deliberately rather
     * than silently inherited, exactly as difficult-conversation does.
     * `timeBudget.totalSeconds` is null for this type (see `timeBudget`
     * below), so `budgetPressure` can never contribute. The 60-second figure
     * is `firstTurnWindowSeconds`, a SEPARATE soft-window mechanism that
     * does not feed this term. Its inherited 0.25 share is what funds
     * hostility here.
     *
     * Arithmetic (excluding `maxCueAcceleration`, deliberately left at the
     * inherited 0.2):
     *   0 + 0.10 + 0.25 + 0.05 + 0.20 + 0.40 = 1.00
     *   (budgetPressure + turnCountPressure + repeatedResponse +
     *    shortResponseStreak + noCommonGround + hostility)
     * Phase 20's other causes stay 0: `severeContent` acts through the
     * threshold lift and would be double-counted if weighted here, and
     * `positionUnacknowledged` / `stonewalling` / `nonAnswer` describe
     * failures this interaction does not measure — a listener holds no
     * position, and the STUDENT is the one doing the talking.
     *
     * CHOSEN TO PRESERVE THE EXISTING WALK-OUT EXACTLY. The threshold stays
     * at 0.5: it carries recorded live-UAT provenance (commit `524544e`
     * lowered it 0.72 -> 0.5) and is not this change's to retune. These
     * weights were picked by measuring four candidate profiles against the
     * inherited baseline, and this one reproduces the baseline's
     * boredom-path and strong-pitch numbers IDENTICALLY:
     *
     *   fixture        baseline -> this profile
     *   6 bland        0.475      0.475   (no cross, unchanged)
     *   10 bland       0.525      0.525   (crosses, unchanged)
     *   16 bland       0.550      0.550   (crosses, unchanged)
     *   3 strong       0.250      0.250   (no cross, unchanged)
     *   10 strong      0.325      0.325   (no cross, unchanged)
     *   8 terse        0.700      0.550   (still crosses, smaller margin)
     *   2 hostile      0.450      0.717   (now crosses: THE FIX)
     *   3 hostile      0.450      0.850   (now crosses: THE FIX)
     *
     * So the "lost interest" walk-out this type was built for is untouched,
     * a good pitch is no closer to the line than before, and one sharp
     * remark still does NOT end a pitch (1 hostile turn = 0.133) — it takes
     * a pattern.
     *
     * PROVISIONAL UNTIL CALIBRATED — the evidence is that measured
     * comparison in `scripts/verify-interview-walkout.ts` section 12,
     * approved by the user 2026-11-28, with no live session.
     */
    disengagementWeights: {
      budgetPressure: 0,
      turnCountPressure: 0.1,
      repeatedResponse: 0.25,
      shortResponseStreak: 0.05,
      noCommonGround: 0.2,
      hostility: 0.4,
      severeContent: 0,
      positionUnacknowledged: 0,
      stonewalling: 0,
      nonAnswer: 0,
    },
    /**
     * quick-007. Without this map `buildWalkOutFragment` falls back to
     * `reason || "lost_interest"`, so a walk-out CAUSED by abuse would be
     * recorded as the listener losing interest — a cohort query could never
     * tell the two apart. `lost_interest` stays the honest label for the
     * engagement causes; conduct gets its own.
     *
     * `offensive_content` is appended to `avatarEndReasons` above for the
     * severe tier, reused verbatim from difficult-conversation and the three
     * interview presets so conduct groups across every interaction type.
     */
    avatarEndReasonByCause: {
      severe_content: "offensive_content",
      hostility: "offensive_content",
      no_common_ground: "no_common_ground",
      turn_count_pressure: "lost_interest",
      repeated_response: "lost_interest",
      short_response_streak: "lost_interest",
      // `budget_pressure` is deliberately ABSENT: its weight is 0 above
      // because `timeBudget.totalSeconds` is null, so it can never be a
      // dominant cause. Mapping it would imply a path that cannot run.
      // `pitch_too_long` and `unclear_ask` stay in `avatarEndReasons` for
      // the model's own marker, which is still honoured when no mapped
      // cause dominates.
    },
  },
  // Permissive default — there is no document to gate.
  visibleContext: { visibleChannels: "*" },
  // The ENGINE already records terminationReason and terminationAtSeconds as
  // columns; the outcome record carries only what the model alone can know —
  // the prose reasons behind the walk-out and whether common ground was
  // actually established. Do not duplicate the columns here.
  outcome: {
    fields: [
      {
        key: "earlyEndReasons",
        label: "Early-end reasons",
        kind: "string",
        required: false,
      },
      {
        key: "commonGroundFound",
        label: "Common ground found",
        kind: "boolean",
        required: true,
      },
    ],
  },
  // The SESSION has no budget (open-ended follow-ups); the 60-second figure
  // is the soft window on the student's opening turn, and it is soft by
  // construction — lib/engine/time-budget.ts has no hard-stop output.
  timeBudget: {
    totalSeconds: null,
    warnAtRemainingSeconds: null,
    firstTurnWindowSeconds: 60,
    adjustableRangeSeconds: null,
  },
  // Pitch subject and knowledge level are collected in the wizard, so the
  // instance does not exist before setup runs.
  instance: { required: true, authoredInWizard: true },
  // Decided in 14-05: a short session with no cursor to persist.
  checkpointing: "none",
  finishPendingFlip: "request-path",
  supportsRetry: true,
  // CameraConsentStep is appended by SetupWizard for every type (13-09) and
  // must NOT appear here. Plan 14-10 builds PitchSubjectStep /
  // ListenerKnowledgeStep against these declarations.
  setupSteps: [
    {
      id: "pitch-subject",
      label: "What you're pitching",
      customComponent: "PitchSubjectStep",
    },
    {
      id: "listener-knowledge",
      label: "Listener knowledge",
      customComponent: "ListenerKnowledgeStep",
    },
  ],
  postProcessScores: applyEarlyEndCap,
};
