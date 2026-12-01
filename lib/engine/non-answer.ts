/**
 * Pure, deterministic non-answer classification over student text.
 *
 * This module decides NOTHING about termination or walk-outs — it only
 * answers "did this turn fail to answer the question?". Written in
 * `lib/engine/hostility.ts`'s style and holding its invariants: no model
 * call, no I/O, no clock, no randomness, and the avatar's structured
 * disengagement cue can never reach it (REQ-79's rule, unchanged). The same
 * input text always returns the same verdict.
 *
 * ---------------------------------------------------------------------------
 * THE CORE DESIGN CONSTRAINT
 * ---------------------------------------------------------------------------
 * In an interview, "I don't know" is sometimes the BEST available answer.
 * Admitting a gap and then reasoning toward an estimate is a strength, and a
 * detector that punishes it would punish exactly the intellectual honesty an
 * interview should reward:
 *
 *   COUNTS      "I don't know."
 *   COUNTS      "Pass."
 *   EXEMPT      "I don't know the exact figure, but I'd triangulate it from
 *                headcount and average contract value."
 *   EXEMPT      "I haven't hit that exact situation, but the closest was a
 *                vendor who missed a delivery date."
 *
 * This is structurally the same problem `hostility.ts` solves with
 * `POSITION_OBJECT_PATTERN` (judgment of the WORK is firm, not hostile), and
 * it is solved the same way: a veto pattern plus a bound, where the attack
 * term alone is never sufficient.
 *
 * Two guards do the work and they are deliberately INDEPENDENT, so neither
 * carries the whole decision:
 *   1. `SUBSTANTIVE_ATTEMPT` — the veto. An acknowledged gap followed by an
 *      attempt is not a non-answer.
 *   2. `NON_ANSWER_MAX_WORDS` — a ceiling, so a long developed reply can
 *      never be reduced to its opening clause even if it phrases its attempt
 *      in words the veto does not list.
 * Verified independent: with the veto disabled, two corpus rows still pass on
 * the ceiling alone (bite-proof, 2026-11-28).
 *
 * ---------------------------------------------------------------------------
 * CALIBRATION — every constant below is PROVISIONAL UNTIL CALIBRATED
 * ---------------------------------------------------------------------------
 * 18-VALIDATION.md's policy applies verbatim: "Do not retune thresholds,
 * weights, or cue acceleration without explicit human calibration approval."
 * The ONLY evidence behind this lexicon, the veto list and the 25-word
 * ceiling is `scripts/verify-interview-walkout.ts`'s two corpora — an 8-row
 * hedged-but-strong false-positive corpus and a 10-row bare-non-answer
 * true-positive corpus. Approved by the user on 2026-11-28 against those
 * fixtures and nothing else: no live session, no human-labelled transcript.
 * Per 12-TUNING.md's precedent this records what the numbers rest on; it does
 * not imply they were tuned against real sessions.
 *
 * Relationship to `STONEWALLING_PATTERN` (lib/engine/disengagement.ts): that
 * pattern matches WHOLE-TURN refusals in a defiant register ("no comment",
 * "I'm not discussing this"). This module matches an OPENER in an
 * incapable register ("I don't know", "pass"). Refusing to engage and being
 * unable to answer are different failures and are reported as different
 * causes; neither is reclassified as the other.
 */

/**
 * A turn that declines or fails to answer. Anchored at the START of the turn
 * (after optional filler) rather than requiring a whole-turn match, so a
 * bare non-answer with a trailing "sorry" still counts — while the veto and
 * the ceiling below keep a developed answer safe.
 */
const NON_ANSWER_OPENER =
  /^\s*(?:u+m+,?\s*|uh,?\s*|er,?\s*|well,?\s*|honestly,?\s*|i mean,?\s*)*(i (?:really |honestly )?(?:don'?t|do not) know|i have no idea|no idea|i'?m not sure|not sure|i can'?t answer(?: that| this)?|i (?:don'?t|do not) have an answer|pass|skip(?: that| this)?|next question|can we (?:skip|move on)|i (?:don'?t|do not) remember|nothing comes to mind|i can'?t think of (?:anything|one|any))\b/i;

/**
 * THE VETO. Acknowledged uncertainty followed by a substantive attempt is
 * never a non-answer (user decision 2026-11-28). Deliberately lists
 * CONTRAST markers and ATTEMPT markers only — not general content words —
 * so it vetoes on evidence of reasoning rather than on mere length, which
 * is the ceiling's job.
 */
const SUBSTANTIVE_ATTEMPT =
  /\b(but|however|though|although|that said|what i (?:would|'d)|i (?:would|'d)|my (?:approach|instinct|guess|read|sense)|let me (?:think|work)|i'?d (?:start|guess|triangulate|estimate|approach|break|say)|the closest|if i had to|my best guess|here'?s how|the way i'?d|off the top of my head)\b/i;

/**
 * Ceiling, in words. A reply longer than this is never a non-answer however
 * it opens — the second, independent guard described in the header.
 */
const NON_ANSWER_MAX_WORDS = 25;

/**
 * True iff this single student turn failed to answer. Order matters: the
 * opener must match, the veto must not fire, and the reply must be short
 * enough that its opener fairly characterises the whole turn.
 */
export function detectNonAnswer(text: string): boolean {
  const trimmed = text.trim();

  if (!NON_ANSWER_OPENER.test(trimmed)) return false;
  if (SUBSTANTIVE_ATTEMPT.test(trimmed)) return false;

  return trimmed.split(/\s+/).filter(Boolean).length <= NON_ANSWER_MAX_WORDS;
}

/**
 * How many of the MOST RECENT consecutive student turns were non-answers.
 *
 * A streak, not a lifetime count, exactly like `stonewallingStreak` — one
 * real answer resets the count going forward. Pressure already earned is
 * never erased, because `computeDisengagementOverTranscript` replays prefix
 * by prefix and the value only ratchets upward (REQ-99's one-way rule).
 */
export function nonAnswerStreak(studentMessages: string[]): number {
  let streak = 0;

  for (const message of [...studentMessages].reverse()) {
    if (!detectNonAnswer(message)) break;
    streak += 1;
  }

  return streak;
}
