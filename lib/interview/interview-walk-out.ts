/**
 * The walk-out policy for the three BEHAVIOURAL interview presets —
 * `general`, `technical` and `early-career`.
 *
 * An interviewer can end an interview early. Until quick-007 the avatar never
 * could: every interview preset declared `avatarMayEnd: false`, so a candidate
 * could stonewall, insult the interviewer or say something severe and the
 * interview ran its full length. The mechanism to end it already existed and
 * was slug-agnostic (Phase 18, extended by Phase 20); no type had opted in.
 *
 * This module is the single place the opt-in is expressed, so the three
 * presets cannot drift apart. It is spread into `makeInterviewTypeConfig`'s
 * `terminationPolicy` in `lib/engine/registry.ts`, and that builder serves
 * ONLY those three presets — which is what makes the scope decision
 * expressible without a slug branch. The five problem interviews build through
 * `makeProblemInterviewTypeConfig`, which declares its own
 * `avatarMayEnd: false` and is unaffected.
 * `scripts/verify-interview-walkout.ts`'s SCOPE FENCE enforces exactly that.
 *
 * ---------------------------------------------------------------------------
 * CALIBRATION — every number here is PROVISIONAL UNTIL CALIBRATED
 * ---------------------------------------------------------------------------
 * 18-VALIDATION.md governs verbatim: "Do not retune thresholds, weights, or
 * cue acceleration without explicit human calibration approval." These values
 * carry that approval, granted by the user on 2026-11-28 against
 * `scripts/verify-interview-walkout.ts`'s fixtures and NOTHING ELSE — no live
 * session, no human-labelled transcript. Per 12-TUNING.md that is recorded as
 * what the numbers rest on, not as evidence they are correct.
 */

import type { DisengagementWeights } from "../engine/disengagement";
import type { TerminationPolicyConfig } from "../engine/types";

/**
 * The value a replayed transcript must reach before the avatar may end.
 *
 * 0.45, NOT 0.5 — deliberately. Both crossing paths in the battery saturate
 * at exactly 0.500, and `20-EPSILON-MARGIN.md` forbids resting a decision
 * there: "A threshold crossing that depends on float representation is not a
 * tuned threshold." 0.45 leaves a 0.05 margin above the saturated value and
 * costs nothing at the safe end, because zeroing the five "working as
 * designed" terms below parks a strong candidate at 0.000 — not just under
 * the line, but nowhere near it.
 *
 * PROVISIONAL UNTIL CALIBRATED.
 */
export const INTERVIEW_DISENGAGEMENT_THRESHOLD = 0.45;

/**
 * Six assistant turns before any non-severe walk-out.
 *
 * Higher than difficult-conversation's 4 because the failure being detected
 * is different in kind. A courageous conversation can be unmistakably over in
 * two exchanges; "this candidate cannot answer" is a judgment that needs
 * several questions behind it, and an interview that ends at turn 3 gives the
 * evaluator almost nothing to grade. Six is roughly three real exchanges.
 *
 * Severe content is EXEMPT — `resolveTermination`'s existing carve-out
 * (Phase 20's `severeContent` floor override) lets a slur, a threat or
 * harassment end the interview immediately. That carve-out lives in
 * `lib/engine/termination.ts`, not here; this is one number, not a second
 * floor mechanism.
 *
 * PROVISIONAL UNTIL CALIBRATED.
 */
const INTERVIEW_END_FLOOR_TURNS = 6;

/**
 * Two assistant turns before an `escalated` walk-out (user decision
 * 2026-12-01, after a live session where "I'm going to bite you" at question
 * 3 drew a goodbye the 6-turn floor then rejected, so the interviewer kept
 * going). Hostility aimed at the interviewer does not need three exchanges of
 * evidence the way "cannot answer" does. The disengagement threshold still
 * has to be reached, so a single sharp remark from an otherwise engaged
 * candidate does not end it; the hostility detector has to agree.
 *
 * PROVISIONAL UNTIL CALIBRATED.
 */
const INTERVIEW_ESCALATED_FLOOR_TURNS = 2;

/**
 * The interview weight profile.
 *
 * THE CENTRAL DECISION (user, 2026-11-28): five of the inherited default
 * terms are set to ZERO, because in an interview they measure things that are
 * working as designed rather than things going wrong:
 *
 *   budgetPressure      0 — an interview is SUPPOSED to use its full time.
 *   turnCountPressure   0 — and its full question count.
 *   repeatedResponse    0 — a candidate reusing one prepared STAR story
 *                           across two related questions is NORMAL interview
 *                           behaviour, not disengagement.
 *   noCommonGround      0 — a negotiation idea; an interview is not a search
 *                           for agreement.
 *   positionUnacknowledged 0 — the interviewer holds no position to be
 *                           acknowledged.
 *
 * This zeroing is not cosmetic. Measured on the default profile, a STRONG
 * 12-turn candidate reached 0.513 against a 0.5 threshold — 0.35 from budget
 * and turn count alone, plus 0.376 from legitimate STAR-story reuse — i.e.
 * the best candidate in the battery would have been walked out on for
 * interviewing well. Inheriting the defaults here was never viable.
 *
 * What remains measures real failure:
 *   hostility           0.50 — insults, contempt, abuse aimed at the
 *                              interviewer. Weighted highest because it is
 *                              the least ambiguous and the most consequential.
 *   nonAnswer           0.40 — repeated inability to answer
 *                              (`lib/engine/non-answer.ts`), with
 *                              acknowledged-uncertainty-plus-attempt exempt.
 *   shortResponseStreak 0.10 — one-word replies. Small on purpose: terse is
 *                              a style, not a failure, so it can colour a
 *                              crossing but never cause one.
 *   severeContent       0    — NOT a graded term. Severe content acts through
 *                              the floor carve-out and the threshold lift in
 *                              `computeDisengagement`, so giving it weight
 *                              here would count it twice.
 *   stonewalling        0    — refusing to engage is Phase 20's DC signal,
 *                              in a defiant register. Interviews measure
 *                              INABILITY instead, via nonAnswer. Separate
 *                              causes, so a report says which one happened.
 *
 * Arithmetic (excluding `maxCueAcceleration`, which keeps the inherited 0.2
 * and is deliberately NOT overridden — REQ-79's cap on how much the avatar's
 * own cue may accelerate an already-derived value):
 *   0 + 0 + 0 + 0.10 + 0 + 0.50 + 0 + 0 + 0 + 0.40 = 1.00
 *   (budgetPressure + turnCountPressure + repeatedResponse +
 *    shortResponseStreak + noCommonGround + hostility + severeContent +
 *    positionUnacknowledged + stonewalling + nonAnswer)
 *
 * Asserted mechanically in `scripts/verify-interview-walkout.ts`, because a
 * profile that sums to less than 1.0 can never reach a 1.0-scaled threshold
 * and would disable the walk-out silently.
 *
 * PROVISIONAL UNTIL CALIBRATED.
 */
const INTERVIEW_DISENGAGEMENT_WEIGHTS: Partial<DisengagementWeights> = {
  budgetPressure: 0,
  turnCountPressure: 0,
  repeatedResponse: 0,
  shortResponseStreak: 0.1,
  noCommonGround: 0,
  hostility: 0.5,
  severeContent: 0,
  positionUnacknowledged: 0,
  stonewalling: 0,
  nonAnswer: 0.4,
};

/**
 * The closed reason vocabulary. The model may not invent a reason: it emits
 * one of these in `<engine-end reason="..." />` and
 * `resolveTermination` gate 2 rejects anything else.
 *
 * `escalated` and `offensive_content` are reused VERBATIM from
 * difficult-conversation (user decision 2026-11-28) so a cohort query can
 * group conduct failures across interaction types instead of needing a
 * per-type synonym table.
 */
const INTERVIEW_END_REASONS = [
  // The interviewer has seen enough. The general case.
  "ended_early",
  // Questions went repeatedly unanswered — the nonAnswer path.
  "unanswered_questions",
  // The candidate turned on the interviewer. Shared with DC.
  "escalated",
  // Slurs, harassment, threats. Shared with DC, and the only reason that can
  // fire before the turn floor. Reporting-layer only: the avatar still leaves
  // IN CHARACTER (20-CONTEXT.md's locked decision), and nothing in the
  // session shell branches on it to break frame.
  "offensive_content",
] as const;

/**
 * Which reason a walk-out is recorded under, given the cause that dominated
 * the crossing.
 *
 * EVERY cause with non-zero weight above MUST appear here, plus
 * `severe_content`, which crosses through the lift rather than through its
 * weight. `buildWalkOutFragment` falls back to `reason || "lost_interest"`
 * when a cause is unmapped, and `lost_interest` is NOT in
 * `INTERVIEW_END_REASONS` — so gate 2 would reject the forced farewell and
 * the session would never end. That exact pair is what silently broke Phase
 * 20's walk-out, and `scripts/verify-interview-walkout.ts` now asserts the
 * mapping mechanically rather than trusting this comment.
 */
const INTERVIEW_END_REASON_BY_CAUSE = {
  severe_content: "offensive_content",
  hostility: "escalated",
  non_answer: "unanswered_questions",
  short_response_streak: "ended_early",
} as const;

/**
 * Spread into `makeInterviewTypeConfig`'s `terminationPolicy`. `studentMayEnd`
 * stays true and untouched: the student's own exit is Phase 15's guarantee and
 * a walk-out must never be the only way a session can end.
 */
export const INTERVIEW_WALK_OUT_POLICY = {
  avatarMayEnd: true,
  avatarEndReasons: [...INTERVIEW_END_REASONS],
  avatarEndFloor: {
    minAssistantTurns: INTERVIEW_END_FLOOR_TURNS,
    minAssistantTurnsByReason: { escalated: INTERVIEW_ESCALATED_FLOOR_TURNS },
  },
  disengagementThreshold: INTERVIEW_DISENGAGEMENT_THRESHOLD,
  disengagementWeights: INTERVIEW_DISENGAGEMENT_WEIGHTS,
  avatarEndReasonByCause: INTERVIEW_END_REASON_BY_CAUSE,
} satisfies Partial<TerminationPolicyConfig>;
