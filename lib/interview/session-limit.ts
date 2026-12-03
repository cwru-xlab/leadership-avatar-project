/**
 * Issue #122 — interviews end at the length they advertise.
 *
 * The Quick / Standard / Extended presets (`customization-options.ts`) promise
 * "~10 min / 5 questions" and so on, but until now that promise was a prompt
 * hint only: nothing ever ended the session, and even after the interviewer
 * said goodbye the student had to click End. Decision (user, 2026-11-30):
 *
 *   - When the target is reached (time, or for the behavioural presets the
 *     planned question count, whichever comes first) the interviewer is told
 *     to WRAP UP: take the candidate's questions, then say goodbye.
 *   - That goodbye carries `<engine-end reason="interview_complete" />`, and
 *     the session auto-finishes to the report — the same lock / farewell /
 *     auto-finish path a walk-out uses.
 *   - A fixed 2-minute grace past the target time. Once it runs out, the
 *     server tells the interviewer THIS reply is the goodbye and ends the
 *     session on it whether or not the model remembered the marker.
 *   - Scope: every interview that advertises a length — the three
 *     behavioural presets and the five problem interviews (time only for
 *     those: their 1-2 "questions" are problems, not a pacing count).
 *
 * This is deliberately NOT a walk-out. It bypasses the disengagement gates
 * (floor, threshold) because running out of time is not disengagement, and
 * it is accepted only on server-derived evidence that the limit was reached,
 * so a model cannot use it to end an interview early. No score effect.
 *
 * Pure: no I/O, no clock. Callers pass elapsed seconds.
 */

/** The recorded termination reason for an interview that reached its length. */
export const INTERVIEW_COMPLETE_REASON = "interview_complete";

/** Fixed grace past the target time before the closing turn is forced. */
export const SESSION_LIMIT_GRACE_SECONDS = 120;

/** Marker the interviewer appends to its final goodbye. */
export const INTERVIEW_COMPLETE_MARKER = `<engine-end reason="${INTERVIEW_COMPLETE_REASON}" />`;

export type SessionLimitPhase = "running" | "wrap_up" | "overtime";

export interface SessionLimitPolicy {
  /** Reason recorded when the session ends at its limit. */
  completionReason: string;
  /** Seconds past the target time before the closing turn is forced. */
  graceSeconds: number;
  /**
   * Whether reaching the planned question count also starts the wrap-up.
   * True for the behavioural presets; false for problem interviews, whose
   * `targetQuestionCount` counts problems, not paced questions.
   */
  countsQuestions: boolean;
}

export const BEHAVIOURAL_SESSION_LIMIT: SessionLimitPolicy = {
  completionReason: INTERVIEW_COMPLETE_REASON,
  graceSeconds: SESSION_LIMIT_GRACE_SECONDS,
  countsQuestions: true,
};

export const PROBLEM_SESSION_LIMIT: SessionLimitPolicy = {
  completionReason: INTERVIEW_COMPLETE_REASON,
  graceSeconds: SESSION_LIMIT_GRACE_SECONDS,
  countsQuestions: false,
};

export interface SessionLimitInput {
  policy: SessionLimitPolicy | null | undefined;
  elapsedSeconds: number;
  targetMinutes: number | null | undefined;
  questionsAsked?: number | null;
  targetQuestionCount?: number | null;
}

export interface SessionLimitState {
  phase: SessionLimitPhase;
  reachedBy: "time" | "questions" | null;
  /**
   * Whether the interviewer's own goodbye may end the session now. True from
   * wrap_up on, and also while still running once EARLY_CLOSE_FRACTION of the
   * time or question count is used (user decision 2026-11-30: an interviewer
   * who finishes its sequence a little early should not be left repeating
   * goodbyes). Earlier than that, the goodbye is ignored and the interview
   * continues.
   */
  closeAllowed: boolean;
}

/** Share of the time / question target after which a self-close is accepted. */
export const EARLY_CLOSE_FRACTION = 0.8;

/**
 * Where a session stands against its advertised length.
 *
 * - `running`  — under the target time and (if counted) the question count.
 * - `wrap_up`  — target time reached, or the last planned question has been
 *                asked. The interviewer should close; the completion marker
 *                is accepted from here on.
 * - `overtime` — target time + grace reached. This reply must be the goodbye,
 *                and the server ends the session on it.
 */
export function resolveSessionLimit({
  policy,
  elapsedSeconds,
  targetMinutes,
  questionsAsked,
  targetQuestionCount,
}: SessionLimitInput): SessionLimitState {
  if (!policy || !targetMinutes || targetMinutes <= 0) {
    return { phase: "running", reachedBy: null, closeAllowed: false };
  }
  const elapsed = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;
  const targetSeconds = targetMinutes * 60;

  if (elapsed >= targetSeconds + policy.graceSeconds) {
    return { phase: "overtime", reachedBy: "time", closeAllowed: true };
  }
  if (elapsed >= targetSeconds) {
    return { phase: "wrap_up", reachedBy: "time", closeAllowed: true };
  }
  const countsQuestions =
    policy.countsQuestions &&
    typeof questionsAsked === "number" &&
    typeof targetQuestionCount === "number" &&
    targetQuestionCount > 0;
  if (countsQuestions && questionsAsked! >= targetQuestionCount!) {
    return { phase: "wrap_up", reachedBy: "questions", closeAllowed: true };
  }
  const nearTime = elapsed >= targetSeconds * EARLY_CLOSE_FRACTION;
  const nearQuestions =
    countsQuestions &&
    questionsAsked! >= Math.ceil(targetQuestionCount! * EARLY_CLOSE_FRACTION);
  return { phase: "running", reachedBy: null, closeAllowed: nearTime || nearQuestions };
}

// ---------------------------------------------------------------------------
// Counting questions from the transcript
// ---------------------------------------------------------------------------

/**
 * Follow-up wording: a probe for more detail on the SAME question. Kept
 * conservative — a planned question that happens to say "walk me through"
 * is not caught by this alone.
 */
const FOLLOW_UP_CUE =
  /\b(you mentioned|you said|you described|specifically|specific example|more specific|be (?:as |a bit more )?specific|concrete example|bring(?:ing)? (?:it|us|this) back|back to (?:the|my) (?:original )?question|focus back|elaborate|tell me (?:a bit |a little )?more|say (?:a bit |a little )?more|what exactly|could you clarify|more detail)\b/i;

/** The interviewer inviting the candidate's own questions — not a question asked of them. */
const CANDIDATE_QUESTIONS_INVITE =
  /\b(any )?questions? for me\b|anything you(?:'|\u2019)?d like to ask|questions (?:about|on) (?:the|our) (?:role|team|company|organization)/i;

const STOPWORDS = new Set(
  "a an and are as at be but by can could did do does for from had has have how i if in into is it its me my of on or our so that the their them then there this to was we were what when where which who why will with would you your yourself about tell time".split(
    " ",
  ),
);

function lastQuestionSentence(text: string): string | null {
  const stripped = text.replace(/<[^>]+>/g, " ");
  const index = stripped.lastIndexOf("?");
  if (index < 0) return null;
  const before = stripped.slice(0, index);
  const start = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"));
  return stripped.slice(start + 1, index + 1).trim();
}

function contentWords(sentence: string): Set<string> {
  return new Set(
    sentence
      .toLowerCase()
      .replace(/[^a-z\s]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOPWORDS.has(word)),
  );
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/**
 * The prompt allows ONE follow-up per question, but the live UAT saw the model
 * probe twice when an answer stayed off-topic. Two is tolerated; a third probe
 * counts as a new question, so the count can never stall indefinitely (and the
 * time limit backstops it regardless).
 */
const MAX_FOLLOW_UPS_PER_QUESTION = 2;

/** Share of content words two questions must share to read as the same question. */
const SAME_QUESTION_OVERLAP = 0.5;

/**
 * Planned questions asked so far, counted from the interviewer's own turns.
 *
 * User decision (2026-11-30): the advertised count is of real questions — a
 * follow-up asked because an answer was not specific must NOT use one up.
 * The `<interview-turn>` markers cannot be trusted for this (the live UAT saw
 * them dropped on most turns: 3 counted, ~7 asked), and they are stripped
 * from history anyway, so this reads the text:
 *
 *   - a turn with no question, or one inviting the candidate's questions,
 *     counts nothing;
 *   - a question is a follow-up (not counted) when it uses follow-up wording
 *     or mostly repeats the planned question it follows — at most
 *     MAX_FOLLOW_UPS_PER_QUESTION in a row;
 *   - everything else counts.
 */
export function countPlannedQuestions(
  transcript: ReadonlyArray<{ role: string; content: string }>,
): number {
  let count = 0;
  // Content words of the planned question being probed, and how many
  // follow-ups it has had in a row.
  let base: Set<string> | null = null;
  let followUpsInRow = 0;
  for (const message of transcript) {
    if (message.role !== "assistant") continue;
    const question = lastQuestionSentence(message.content);
    if (!question || CANDIDATE_QUESTIONS_INVITE.test(question)) {
      continue;
    }
    const words = contentWords(question);
    const isFollowUp: boolean =
      base !== null &&
      followUpsInRow < MAX_FOLLOW_UPS_PER_QUESTION &&
      (FOLLOW_UP_CUE.test(message.content) ||
        overlap(words, base) >= SAME_QUESTION_OVERLAP);
    if (isFollowUp) {
      followUpsInRow += 1;
    } else {
      count += 1;
      base = words;
      followUpsInRow = 0;
    }
  }
  return count;
}

const COMPLETION_MARKER_ANYWHERE = new RegExp(
  `\\s*<engine-end\\b[^>]*\\breason=(?:"${INTERVIEW_COMPLETE_REASON}"|'${INTERVIEW_COMPLETE_REASON}')[^>]*\\/?>`,
  "gi",
);

/**
 * Strips every completion marker from a reply, wherever the model put it.
 *
 * The generic termination parser only reads a TRAILING `<engine-end>`, but an
 * interview reply must also end with its `<interview-turn>` marker, and the
 * model does not reliably order the two. A completion marker left mid-text
 * would be spoken aloud, so it is removed unconditionally — whether it counts
 * is decided separately, from server evidence.
 */
export function extractCompletionMarker(text: string): {
  cleanedText: string;
  requested: boolean;
} {
  let requested = false;
  const cleanedText = text.replace(COMPLETION_MARKER_ANYWHERE, () => {
    requested = true;
    return "";
  });
  return { cleanedText: requested ? cleanedText.trimEnd() : text, requested };
}

/**
 * The per-turn progress-note lines for the wrap-up / overtime phases. Empty
 * while running, so a running session's tail is byte-identical to before.
 */
export function sessionLimitProgressLines(phase: SessionLimitPhase | undefined): string[] {
  if (phase === "wrap_up") {
    return [
      `Interview length reached — wrap up now. Do not start a new planned question or problem step. ` +
        `If you have not yet asked whether the candidate has questions for you, ask now; answer any question briefly. ` +
        `When nothing is left, give a warm, brief goodbye and end that goodbye reply with ${INTERVIEW_COMPLETE_MARKER} on the very last line.`,
    ];
  }
  if (phase === "overtime") {
    return [
      `Time is up. This reply IS your closing goodbye: briefly acknowledge what the candidate just said, ` +
        `thank them in one or two warm sentences, and say goodbye. Ask nothing. ` +
        `End the reply with ${INTERVIEW_COMPLETE_MARKER} on the very last line.`,
    ];
  }
  return [];
}

/** Session-constant system-prompt paragraph for every interview with a limit. */
export const SESSION_LIMIT_PROMPT_PARAGRAPH = `When you give your final goodbye — the reply that actually ends the interview, after any candidate questions have been answered — add this marker on its own line at the very end, after every other marker: ${INTERVIEW_COMPLETE_MARKER}
Use it only on that final goodbye: once the progress note says the interview length is reached, or when you have genuinely finished the whole interview yourself. Never use it while you are still asking or answering a question.`;
