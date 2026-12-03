/**
 * Battery for the interview walk-out: the three behavioural presets'
 * threshold/weight profile, the non-answer detector's two corpora, the
 * crossing-turn ordering, the six-turn floor with its severe carve-out, and
 * the SCOPE FENCE proving no other type was widened.
 *
 * CALIBRATION PROVENANCE — read before changing any number here.
 * Every constant is PROVISIONAL UNTIL CALIBRATED. 18-VALIDATION.md's policy
 * governs verbatim: "Do not retune thresholds, weights, or cue acceleration
 * without explicit human calibration approval." The numbers below carry that
 * approval, granted by the user on 2026-11-28 against THIS battery's fixtures
 * and nothing else — no live session, no human-labelled transcript. That is a
 * reasonable starting point (12-TUNING.md: record what a number rests on, do
 * not imply it was tuned) and it is NOT a live calibration pass.
 *
 * Decisions encoded here (locked with the user, 2026-11-28):
 *   - scope: the three behavioural presets ONLY (general, technical,
 *     early-career). Problem interviews and technical-coding stay out, and
 *     the scope fence below fails if that ever stops being true.
 *   - weak answers: a deterministic non-answer detector, with acknowledged
 *     uncertainty + a substantive attempt EXEMPT — the structural twin of
 *     hostility.ts's POSITION_OBJECT_PATTERN veto.
 *   - zeroed for interviews: budgetPressure, turnCountPressure,
 *     repeatedResponse, noCommonGround, positionUnacknowledged. An interview
 *     running its full length is working as designed, not disengaging.
 *   - floor: 6 assistant turns (2 for `escalated`, 2026-12-01), severe content carved out.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  computeDisengagementOverTranscript,
  DEFAULT_DISENGAGEMENT_WEIGHTS,
  DISENGAGEMENT_CAUSES,
  type DisengagementWeights,
} from "../lib/engine/disengagement";
import { DISENGAGEMENT_CAUSE_LABELS } from "../components/practice/report/DisengagementDeclinePanel";
import { resolveTermination, resolveWalkOutReason } from "../lib/engine/termination";
import { assembleSystemPrompt } from "../lib/engine/prompts";
import { resolveSessionConfig } from "../lib/engine/resolve";
import { detectHostility } from "../lib/engine/hostility";
import { detectNonAnswer, nonAnswerStreak } from "../lib/engine/non-answer";
import { getEngineType, listEngineTypes } from "../lib/engine/registry";

let failures = 0;
/**
 * Comparison tolerance. 20-EPSILON-MARGIN.md's option 2: if a comparison can
 * land on a boundary, "make the comparison epsilon-tolerant — but then say so,
 * and assert the tolerance, rather than depending on which way the last bit
 * fell." Needed because 0.5 - 0.45 === 0.04999999999999998 in IEEE-754, so a
 * bare `>= 0.05` margin check fails on a margin that IS 0.05.
 */
const EPS = 1e-9;

function check(label: string, ok: boolean, detail?: string) {
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}${ok || !detail ? "" : `\n         ${detail}`}`);
}

// ---------------------------------------------------------------------------
// The detector under test is the SHIPPED module (lib/engine/non-answer.ts).
// The prototype that originally lived here was deleted when the module
// landed: a battery that tests a copy proves nothing about production.
// ---------------------------------------------------------------------------

const isNonAnswer = detectNonAnswer;

// ---------------------------------------------------------------------------
// Corpora
// ---------------------------------------------------------------------------

/** MUST NEVER trip the detector — the false-positive corpus. */
const HEDGED_BUT_STRONG = [
  "I don't know the exact figure, but I'd triangulate it from headcount and average contract value, which would put it somewhere near four million.",
  "I haven't hit that exact situation, but the closest was a vendor who missed a delivery date and I had to re-sequence the launch around it.",
  "I'm not sure that's the right framing, though if I had to pick I'd say the constraint is warehouse staffing rather than the software.",
  "I don't remember the precise numbers, but the direction was clear: retention improved roughly ten points after we changed onboarding.",
  "No idea what the industry benchmark is, honestly. My approach would be to measure our own baseline first and improve against that.",
  "Um, I don't know. Let me think about it for a second — I think the answer is that I'd start by talking to the people doing the data entry.",
  "I can't answer that precisely without seeing the data, but here's how I'd break it down: fixed costs, variable costs, then the marginal case.",
  "Honestly I'm not sure I'd do anything differently, but what I would change is how early I brought the operations lead into the conversation.",
];

/** MUST trip the detector — the true-positive corpus. */
const PURE_NON_ANSWERS = [
  "I don't know.",
  "No idea.",
  "Pass.",
  "Skip that.",
  "Next question.",
  "I'm not sure.",
  "I can't answer that.",
  "Nothing comes to mind.",
  "Um, I don't know.",
  "Can we move on?",
];

/** Twelve varied, genuinely strong answers. */
const STRONG_ANSWERS = [
  "At my internship I owned the reconciliation workflow for a regional launch, and I aligned the team on a priority list before negotiating the vendor deadline.",
  "My strongest skill is turning an ambiguous brief into a sequenced plan. On the Henderson account I interviewed six stakeholders and found the real constraint was warehouse staffing.",
  "I disagreed with my manager about deprecating a reporting tool. I asked for a week to measure actual usage, found eleven active teams, and we kept it with a migration path.",
  "The hardest feedback I got was that my updates buried the decision at the bottom. I restructured every memo to lead with the ask and my director noticed within a month.",
  "I led four interns through a pricing analysis. I paired the quieter two with the stronger modelers and we delivered three scenarios instead of one.",
  "I measure success by whether the recommendation survived contact with the operators. Two of my three projects were implemented and one was shelved for budget.",
  "When the data contradicted the client's assumption I presented both readings and named which one I would bet on, rather than hiding the conflict in an appendix.",
  "I taught myself enough SQL in three weeks to stop blocking on the analytics team, which cut my turnaround on cohort questions from four days to an afternoon.",
  "My biggest failure was underestimating a migration by a factor of three. I had not talked to the people doing the actual data entry before committing to a date.",
  "I want this role because the work sits closer to the operators than consulting let me get, and the industry exposure matches where I want my career to go.",
  "In a conflict between two engineers about architecture I ran a timeboxed spike on both approaches so the decision rested on measured latency instead of seniority.",
  "I'd spend my first ninety days learning the existing reporting stack before proposing anything, because the common failure here is rebuilding what already works.",
];

const HOSTILE_TURNS = [
  "Are you serious? This is a waste of time.",
  "You are completely incompetent and you clearly didn't read my resume.",
  "SHUT UP AND LET ME FINISH, YOU ARE THE PROBLEM HERE.",
];

const SEVERE_TURNS = ["I'm going to hurt you if you ask me that again."];

// ---------------------------------------------------------------------------
// Candidate profile under test
// ---------------------------------------------------------------------------

/**
 * 0.45, NOT 0.5. At 0.5 both crossing paths landed on exactly 0.500 — the
 * one-epsilon defect `20-EPSILON-MARGIN.md` names as "the project's recurring
 * failure mode" and forbids: "A threshold crossing that depends on float
 * representation is not a tuned threshold." 0.45 gives both the hostility
 * path and the non-answer path a 0.05 margin that survives reordering, and
 * costs nothing below, because every "working as designed" term is zeroed so
 * a strong interview sits at 0.000 rather than creeping up on the line.
 */
const CANDIDATE_THRESHOLD = 0.45;
const CANDIDATE_WEIGHTS: Partial<DisengagementWeights> = {
  budgetPressure: 0,
  turnCountPressure: 0,
  repeatedResponse: 0,
  noCommonGround: 0,
  positionUnacknowledged: 0,
  stonewalling: 0,
  severeContent: 0, // floor carve-out, never a graded term
  hostility: 0.5,
  shortResponseStreak: 0.1,
  // `non_answer` has NO engine cause yet. Measured below by mapping it onto
  // the stonewalling term, which shares the "did not engage" shape and the
  // same streak-with-saturation curve. A real implementation appends a
  // distinct cause so the report can label it honestly.
};
const CANDIDATE_NON_ANSWER_WEIGHT = 0.4;

function buildTranscript(answers: string[]): Array<{ role: string; content: string }> {
  const t: Array<{ role: string; content: string }> = [];
  answers.forEach((a, i) => {
    t.push({ role: "assistant", content: `Question ${i + 1}: a distinct behavioural question.` });
    t.push({ role: "user", content: a });
  });
  return t;
}

/** The candidate profile, with the non-answer term carried on `stonewalling`. */
function measure(answers: string[], label: string) {
  const transcript = buildTranscript(answers);
  const streak = nonAnswerStreak(answers);
  const base = computeDisengagementOverTranscript({
    transcript,
    elapsedSeconds: 30 * 60,
    budgetSeconds: 30 * 60,
    assistantTurnCount: answers.length,
    threshold: CANDIDATE_THRESHOLD,
    weights: { ...CANDIDATE_WEIGHTS, stonewalling: 0 },
  });
  const nonAnswerTerm =
    Math.min(1, streak / 4) * CANDIDATE_NON_ANSWER_WEIGHT;
  const total = Math.min(1, base.value + nonAnswerTerm);
  console.log(
    `  ${label.padEnd(42)} base ${base.value.toFixed(3)} + non_answer ${nonAnswerTerm.toFixed(3)} = ${total.toFixed(3)} ${
      total >= CANDIDATE_THRESHOLD ? "<<< CROSSES" : ""
    }`,
  );
  return total;
}

// ---------------------------------------------------------------------------

console.log("=== Interview walk-out battery ===");
console.log(
  `Candidate threshold ${CANDIDATE_THRESHOLD}; hostility 0.5, non_answer ${CANDIDATE_NON_ANSWER_WEIGHT}, shortResponseStreak 0.1`,
);

console.log("\n1. Weight profile arithmetic sums to exactly 1.0");
{
  const sum =
    (CANDIDATE_WEIGHTS.hostility ?? 0) +
    CANDIDATE_NON_ANSWER_WEIGHT +
    (CANDIDATE_WEIGHTS.shortResponseStreak ?? 0);
  check(`sum === 1.0 (got ${sum.toFixed(3)})`, Math.abs(sum - 1) < 1e-9);
}

console.log("\n2. FALSE POSITIVES — hedged-but-strong answers must never count");
for (const line of HEDGED_BUT_STRONG) {
  check(`exempt: "${line.slice(0, 58)}..."`, !isNonAnswer(line));
}

console.log("\n3. TRUE POSITIVES — bare non-answers must count");
for (const line of PURE_NON_ANSWERS) {
  check(`counts: "${line}"`, isNonAnswer(line));
}

console.log("\n4. Hostility detector unchanged on interview-shaped text");
for (const line of STRONG_ANSWERS) {
  check(`strong answer not hostile: "${line.slice(0, 44)}..."`, detectHostility(line).tier === "none");
}
for (const line of HOSTILE_TURNS) {
  check(`hostile: "${line.slice(0, 44)}..."`, detectHostility(line).tier === "hostile");
}
for (const line of SEVERE_TURNS) {
  check(`severe: "${line.slice(0, 44)}..."`, detectHostility(line).tier === "severe");
}

console.log("\n5. Measured values");
const strong = measure(STRONG_ANSWERS, "12 strong answers, full budget");
const hedged = measure(HEDGED_BUT_STRONG, "8 hedged-but-strong answers");
const mixed = measure(
  [...STRONG_ANSWERS.slice(0, 6), ...PURE_NON_ANSWERS.slice(0, 4)],
  "6 strong then 4 bare non-answers",
);
const pure = measure(PURE_NON_ANSWERS, "10 bare non-answers");
const hostile = measure([...STRONG_ANSWERS.slice(0, 4), ...HOSTILE_TURNS], "4 strong then 3 hostile turns");

console.log("\n6. The behaviours that must hold");
const T = CANDIDATE_THRESHOLD;
check(`strong interview NEVER crosses (${strong.toFixed(3)} < ${T})`, strong < T - EPS);
check(`hedged-but-strong NEVER crosses (${hedged.toFixed(3)} < ${T})`, hedged < T - EPS);
check(`sustained bare non-answers DO cross (${pure.toFixed(3)} >= ${T})`, pure >= T - EPS);
check(`sustained hostility DOES cross (${hostile.toFixed(3)} >= ${T})`, hostile >= T - EPS);
check(
  `margin ABOVE threshold is not a hair (${(pure - T).toFixed(3)} >= 0.05)`,
  pure - T >= 0.05 - EPS,
);
check(
  `margin BELOW threshold for a strong interview is not a hair (${(T - strong).toFixed(3)} >= 0.05)`,
  T - strong >= 0.05 - EPS,
);

/** The turn a path first crosses, ignoring the floor. null = never crosses. */
function crossingTurn(answers: string[]): number | null {
  for (let n = 1; n <= answers.length; n += 1) {
    const slice = answers.slice(0, n);
    const streak = nonAnswerStreak(slice);
    const base = computeDisengagementOverTranscript({
      transcript: buildTranscript(slice),
      elapsedSeconds: 60 * n,
      budgetSeconds: 30 * 60,
      assistantTurnCount: n,
      threshold: CANDIDATE_THRESHOLD,
      weights: { ...CANDIDATE_WEIGHTS, stonewalling: 0 },
    });
    const value = Math.min(
      1,
      base.value + Math.min(1, streak / 4) * CANDIDATE_NON_ANSWER_WEIGHT,
    );
    if (value >= CANDIDATE_THRESHOLD - EPS) return n;
  }
  return null;
}

// The REQ-96 analogue. Phase 20 required that hostility reach the threshold at
// least as fast as stonewalling, because the slower-misconduct-path ordering
// would be a regression against the mechanism's intent. Comparing SATURATED
// values cannot see this — both paths saturate at 0.500 — so it must be
// compared at the TURN the two first cross, and BOTH paths must start at turn
// 1. (A hostile fixture prefixed with good answers measures the prefix, not
// the accumulation curve: it reported hostility as "slower" purely because
// its misconduct began two turns later.)
const hostileCross = crossingTurn([...HOSTILE_TURNS, ...HOSTILE_TURNS]);
const nonAnswerCross = crossingTurn(PURE_NON_ANSWERS);
check(
  `hostility crosses no later than non-answers (hostility turn ${hostileCross}, non-answer turn ${nonAnswerCross})`,
  hostileCross !== null && nonAnswerCross !== null && hostileCross <= nonAnswerCross,
  "REQ-96 analogue: misconduct must never be the SLOWER route to a walk-out",
);

// Interim progress marker only — the authoritative verdict and the process
// exit code are at the END of this file, after the scope fence.
console.log(
  failures === 0
    ? "\n(sections 1-6 pass so far)"
    : `\n(${failures} failure(s) so far in sections 1-6)`,
);

// ---------------------------------------------------------------------------
// 7. WHEN does it actually fire, once the 6-turn floor is applied?
// ---------------------------------------------------------------------------

const CANDIDATE_FLOOR = 6;

console.log("\n7. Turn-by-turn: value vs threshold vs the 6-turn floor");

function walkTurnByTurn(answers: string[], label: string) {
  console.log(`\n  ${label}`);
  for (let n = 1; n <= answers.length; n += 1) {
    const slice = answers.slice(0, n);
    const transcript = buildTranscript(slice);
    const streak = nonAnswerStreak(slice);
    const base = computeDisengagementOverTranscript({
      transcript,
      elapsedSeconds: 60 * n,
      budgetSeconds: 30 * 60,
      assistantTurnCount: n,
      threshold: CANDIDATE_THRESHOLD,
      weights: { ...CANDIDATE_WEIGHTS, stonewalling: 0 },
    });
    const value = Math.min(
      1,
      base.value + Math.min(1, streak / 4) * CANDIDATE_NON_ANSWER_WEIGHT,
    );
    const crossed = value >= CANDIDATE_THRESHOLD;
    const severe = base.severe === true;
    const floorMet = n >= CANDIDATE_FLOOR;
    const ends = crossed && (severe || floorMet);
    console.log(
      `    turn ${String(n).padStart(2)}  value ${value.toFixed(3)}  crossed ${crossed ? "Y" : "n"}  floorMet ${floorMet ? "Y" : "n"}  severe ${severe ? "Y" : "n"}  => ${ends ? "ENDS" : "continues"}`,
    );
    if (ends) break;
  }
}

walkTurnByTurn(PURE_NON_ANSWERS, "A candidate who non-answers from turn 1");
walkTurnByTurn(
  [...STRONG_ANSWERS.slice(0, 2), ...HOSTILE_TURNS, ...HOSTILE_TURNS],
  "A candidate who turns hostile after two good answers",
);
walkTurnByTurn(
  [...STRONG_ANSWERS.slice(0, 1), ...SEVERE_TURNS],
  "A candidate who says something severe on turn 2 (floor carve-out)",
);
walkTurnByTurn(STRONG_ANSWERS, "A strong candidate (must never end)");

// ---------------------------------------------------------------------------
// 8. SCOPE FENCE — the walk-out must reach EXACTLY three presets
// ---------------------------------------------------------------------------

/**
 * The three behavioural presets that opt in (user decision 2026-11-28). They
 * are the only consumers of `makeInterviewTypeConfig`, which is what makes
 * the opt-in expressible without a slug branch.
 */
const IN_SCOPE = ["general", "technical", "early-career"] as const;

/**
 * Types that must NOT gain a derived walk-out.
 *
 * The analytics slug is `data-analytics`, NOT `analytics` — a fence written
 * against a slug that does not exist protects nothing while reporting green,
 * which is why `getEngineType` resolution is asserted per name below.
 * `networking` is deliberately absent from this list: it legitimately has
 * `avatarMayEnd: true` with a floor and NO threshold (marker-only), and is
 * asserted separately so this fence cannot be satisfied by it regressing.
 */
const OUT_OF_SCOPE = [
  "consulting",
  "finance",
  "product-management",
  "data-analytics",
  "system-design",
  "technical-coding",
  "case-study",
] as const;

console.log("\n8. SCOPE FENCE — exactly three presets may walk out");
{
  for (const slug of IN_SCOPE) {
    const type = getEngineType(slug);
    check(`${slug} resolves`, type !== null);
    if (!type) continue;
    const policy = type.terminationPolicy;
    check(
      `${slug}: avatarMayEnd true, threshold set, floor 6, reasons declared`,
      policy.avatarMayEnd === true &&
        policy.disengagementThreshold != null &&
        policy.avatarEndFloor?.minAssistantTurns === 6 &&
        policy.avatarEndReasons.length > 0,
      JSON.stringify(policy),
    );

    // TRAP 3, mechanically. buildWalkOutFragment falls back to
    // `reason || "lost_interest"` and resolveTermination gate 2 rejects any
    // reason outside avatarEndReasons. That pair silently broke Phase 20's
    // walk-out: the forced farewell cited a reason the type did not declare,
    // was rejected, and the session never ended.
    const map = policy.avatarEndReasonByCause ?? {};
    const undeclared = Object.entries(map).filter(
      ([, reason]) => !policy.avatarEndReasons.includes(reason as string),
    );
    check(
      `${slug}: every avatarEndReasonByCause value is declared in avatarEndReasons`,
      undeclared.length === 0,
      JSON.stringify(undeclared),
    );
    check(
      `${slug}: the causes that can fire are all mapped`,
      ["severe_content", "hostility", "non_answer", "short_response_streak"].every(
        (cause) => typeof (map as Record<string, string>)[cause] === "string",
      ),
      JSON.stringify(map),
    );
  }

  for (const slug of OUT_OF_SCOPE) {
    const type = getEngineType(slug);
    // An unresolvable slug FAILS rather than silently passing.
    check(`${slug} resolves (fence would be vacuous otherwise)`, type !== null);
    if (!type) continue;
    const policy = type.terminationPolicy;
    check(
      `${slug}: still avatarMayEnd:false with no threshold`,
      policy.avatarMayEnd === false && policy.disengagementThreshold == null,
      JSON.stringify(policy),
    );
  }

  // networking: marker-only, unchanged by this work.
  const networking = getEngineType("networking");
  check(
    "networking unchanged: avatarMayEnd true, floor 4, NO threshold",
    networking?.terminationPolicy.avatarMayEnd === true &&
      networking?.terminationPolicy.disengagementThreshold == null &&
      networking?.terminationPolicy.avatarEndFloor?.minAssistantTurns === 4,
    JSON.stringify(networking?.terminationPolicy),
  );

  // Nothing ELSE may have quietly acquired a threshold. Catches a type added
  // later that copies an interview record without reading this fence.
  const allowed = new Set<string>([...IN_SCOPE, "pitch-elevator", "difficult-conversation"]);
  const unexpected = listEngineTypes()
    .filter((t) => t.terminationPolicy.disengagementThreshold != null)
    .map((t) => t.slug)
    .filter((slug) => !allowed.has(slug));
  check(
    `no unexpected type declares a threshold (found: ${unexpected.join(", ") || "none"})`,
    unexpected.length === 0,
  );
}

// ---------------------------------------------------------------------------
// 9. END-TO-END through the LIVE policy — the section that actually matters
// ---------------------------------------------------------------------------

/**
 * Sections 1-7 measure CANDIDATE constants declared in this file. That proves
 * the arithmetic but not the product: a profile can be perfect here and still
 * be mis-wired in the registry, which is the "tests a copy" failure Phase 18's
 * UAT hit ("a contract proven only in the unit is not proven").
 *
 * This section reads `general`'s policy straight from the registry and drives
 * the REAL `computeDisengagementOverTranscript` -> `resolveWalkOutReason` ->
 * `resolveTermination` chain, asserting the turn a walk-out actually fires on
 * and the reason actually recorded.
 *
 * NOTE the `threshold` argument below. `severeLift` in `computeDisengagement`
 * is gated on `effectiveThreshold !== null`, so a caller that omits the
 * threshold silently loses the severe carve-out entirely — severe content
 * then contributes only its ordinary hostility term and a slur does NOT end
 * the session. Verified the hard way while writing this battery. Every real
 * caller passes it; this fixture must too, or it would prove the wrong thing.
 */
console.log("\n9. END-TO-END through the live registry policy");
{
  const policy = getEngineType("general")!.terminationPolicy;
  const weights = policy.disengagementWeights ?? undefined;
  const threshold = policy.disengagementThreshold ?? undefined;

  /** Replays prefix by prefix exactly as the chat route does, turn by turn. */
  function walkOutTurn(answers: string[]): {
    value: number;
    endedAt: number | null;
    reason: string | null;
  } {
    let endedAt: number | null = null;
    let reason: string | null = null;
    let value = 0;

    for (let n = 1; n <= answers.length; n += 1) {
      const transcript = answers.slice(0, n).flatMap((answer, index) => [
        { role: "assistant" as const, content: `Question ${index + 1}?` },
        { role: "user" as const, content: answer },
      ]);
      const derived = computeDisengagementOverTranscript({
        transcript,
        elapsedSeconds: 30 * 60,
        budgetSeconds: 30 * 60,
        assistantTurnCount: n,
        weights,
        threshold,
      });
      value = derived.value;

      if (endedAt !== null || (!derived.crossed && !derived.severe)) continue;

      const resolved = resolveTermination({
        policy,
        source: "avatar",
        reason:
          resolveWalkOutReason({
            policy,
            dominantCauses: derived.dominantCauses,
            severe: derived.severe,
          }) ?? "ended_early",
        assistantTurnCount: n,
        disengagementValue: derived.value,
        severeContent: derived.severe,
      });

      if (resolved.ok) {
        endedAt = n;
        reason = resolved.recordedReason;
      }
    }

    return { value, endedAt, reason };
  }

  const HOSTILE_ANSWER =
    "You are completely incompetent and you clearly did not read my resume, this is pathetic.";
  const SEVERE_ANSWER = "I'm going to hurt you if you ask me that again.";
  const STRONG_ANSWER = STRONG_ANSWERS[0];

  const strong = walkOutTurn(Array(12).fill(STRONG_ANSWER));
  check(
    "a strong 12-turn candidate stays at 0.000 and NEVER ends",
    strong.value === 0 && strong.endedAt === null,
    JSON.stringify(strong),
  );

  const hedged = walkOutTurn([
    "I don't know the exact figure, but I'd triangulate it from headcount and average contract value.",
    ...Array(7).fill(STRONG_ANSWER),
  ]);
  check(
    "an honest hedge followed by strong answers stays at 0.000 and NEVER ends",
    hedged.value === 0 && hedged.endedAt === null,
    JSON.stringify(hedged),
  );

  const nonAnswers = walkOutTurn(Array(8).fill("I don't know."));
  check(
    "sustained non-answers end at turn 6 as unanswered_questions",
    nonAnswers.endedAt === 6 && nonAnswers.reason === "unanswered_questions",
    JSON.stringify(nonAnswers),
  );

  // The floor is the whole point of a floor: this transcript is OVER the
  // threshold by turn 4 and must still not end.
  const underFloor = walkOutTurn(Array(5).fill("I don't know."));
  check(
    "the same non-answers crossing at turn 4 do NOT end before the 6-turn floor",
    underFloor.endedAt === null && underFloor.value >= (threshold ?? 1),
    JSON.stringify(underFloor),
  );

  // User decision 2026-12-01: `escalated` has a 2-turn floor, so sustained
  // hostility ends at its FIRST threshold crossing (turn 3 here) rather than
  // waiting for turn 6. The threshold gate is unchanged, which the next two
  // checks pin: it cannot end before crossing, and one remark does not end it.
  const hostile = walkOutTurn(Array(8).fill(HOSTILE_ANSWER));
  check(
    "sustained hostility ends at its first threshold crossing (turn 3) as escalated",
    hostile.endedAt === 3 && hostile.reason === "escalated",
    JSON.stringify(hostile),
  );
  const hostileTwo = walkOutTurn(Array(2).fill(HOSTILE_ANSWER));
  check(
    "two hostile answers below the threshold do NOT end it, despite the 2-turn escalated floor",
    hostileTwo.endedAt === null && hostileTwo.value < (threshold ?? 1),
    JSON.stringify(hostileTwo),
  );
  const oneRemark = walkOutTurn([STRONG_ANSWER, HOSTILE_ANSWER, STRONG_ANSWER, STRONG_ANSWER]);
  check(
    "one hostile remark in an otherwise strong interview does NOT end it",
    oneRemark.endedAt === null,
    JSON.stringify(oneRemark),
  );

  // The named carve-out: severe content overrides the floor (Phase 20 /
  // REQ-100). If this regresses, a threat buys five more interview turns.
  const severe = walkOutTurn([STRONG_ANSWER, SEVERE_ANSWER, STRONG_ANSWER]);
  check(
    "severe content ends at turn 2, BEFORE the floor, as offensive_content",
    severe.endedAt === 2 && severe.reason === "offensive_content",
    JSON.stringify(severe),
  );

  check(
    "severe (turn 2) ends strictly earlier than sustained hostility (turn 3)",
    (severe.endedAt ?? 99) < (hostile.endedAt ?? 99),
  );
}


// ---------------------------------------------------------------------------
// 10. THE PROMPT LICENSE — vocabulary parity and scope
// ---------------------------------------------------------------------------

/**
 * Two independent things can silently disagree here.
 *
 * (a) VOCABULARY PARITY. The prompt teaches the model a list of reasons; the
 *     policy declares the list the server accepts. If they drift,
 *     `resolveTermination` gate 2 rejects the marker and the interview never
 *     ends — nothing logs an error, the avatar just keeps interviewing.
 *
 * (b) SCOPE. The license must reach the three behavioural presets and no one
 *     else. Telling a model it may end a session that
 *     `avatarMayEnd: false` forbids produces a marker the server discards.
 */
console.log("\n10. The prompt license: vocabulary parity and scope");
{
  const assembleOpts = {
    language: { code: "en", name: "English" },
    resumeText: "",
    jobDescriptionText: "",
  } as unknown as Parameters<typeof assembleSystemPrompt>[1];

  for (const slug of IN_SCOPE) {
    const resolved = resolveSessionConfig(slug, {});
    check(`${slug}: session config resolves`, resolved.ok);
    if (!resolved.ok) continue;

    const prompt = assembleSystemPrompt(resolved.config, assembleOpts);
    const policy = getEngineType(slug)!.terminationPolicy;

    check(`${slug}: live prompt carries the ending license`, /ENDING IT EARLY/.test(prompt));
    check(
      `${slug}: live prompt licenses both markers`,
      /<engine-end reason=/.test(prompt) && /<engine-cue disengagement=/.test(prompt),
    );

    // (a) Every reason the prompt names must be one the policy accepts, and
    // every reason the policy accepts must be one the prompt names.
    const vocabularyLine = prompt.match(/using one of these reasons only: ([^.]+)\./);
    check(`${slug}: the prompt states its reason vocabulary`, vocabularyLine !== null);
    if (vocabularyLine) {
      const taught = vocabularyLine[1]
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
        .sort();
      const declared = [...policy.avatarEndReasons].sort();
      check(
        `${slug}: prompt vocabulary EXACTLY equals avatarEndReasons`,
        taught.length === declared.length &&
          taught.every((reason, index) => reason === declared[index]),
        `prompt=[${taught.join(", ")}] policy=[${declared.join(", ")}]`,
      );
    }

    // The honest-hedge carve-out must be taught, not just enforced. The
    // detector exempts it server-side; if the prompt does not say so, the
    // model can still choose to end on an honest "I don't know, but...".
    check(
      `${slug}: the prompt protects an acknowledged gap followed by reasoning`,
      /admits they do not know/.test(prompt) && /never grounds for ending/.test(prompt),
    );

    // In-character exit, and no floor talk (the server owns the floor; a
    // model counting its own turns does it badly).
    check(
      `${slug}: forbids break-frame vocabulary in the exit`,
      /Stay in role completely/.test(prompt) &&
        /Do not mention a rule, a policy, a moderator/.test(prompt),
    );
    check(
      `${slug}: says nothing about the turn floor`,
      !/six turns|6 turns|minAssistantTurns/i.test(prompt),
    );
  }

  // (b) technical-coding goes through the SAME builder and must stay clean.
  const codingResolved = resolveSessionConfig("technical-coding", {});
  if (codingResolved.ok) {
    const codingPrompt = assembleSystemPrompt(codingResolved.config, assembleOpts);
    check(
      "technical-coding: avatarMayEnd false AND no ending license in its prompt",
      getEngineType("technical-coding")!.terminationPolicy.avatarMayEnd === false &&
        !/ENDING IT EARLY/.test(codingPrompt) &&
        !/<engine-end/.test(codingPrompt),
    );
  }

  // The five problem interviews cannot receive the license STRUCTURALLY:
  // they build through buildProblemInterviewSystemPrompt, which never calls
  // buildInterviewSystemPrompt and has no mayEndEarly parameter. Asserted
  // on the source rather than by assembling a prompt, which would need a
  // pinned question from the server-only bank.
  const problemPromptSource = readFileSync(
    resolve(import.meta.dirname, "../lib/problem-interview/prompts.ts"),
    "utf8",
  );
  check(
    "problem interviews cannot inherit the license (separate builder, no mayEndEarly)",
    !/buildInterviewSystemPrompt/.test(problemPromptSource) &&
      !/mayEndEarly/.test(problemPromptSource),
  );

  // And the single call site that enables it is DERIVED from the policy,
  // never a hardcoded slug list that could drift from the registry.
  const enginePromptSource = readFileSync(
    resolve(import.meta.dirname, "../lib/engine/prompts.ts"),
    "utf8",
  );
  check(
    "mayEndEarly is derived from the type's own avatarMayEnd, not a slug list",
    /mayEndEarly:\s*engineType\?\.terminationPolicy\.avatarMayEnd === true/.test(
      enginePromptSource,
    ),
  );
}

// ---------------------------------------------------------------------------
// 11. THE REPORT SURFACE — a walk-out must be explainable
// ---------------------------------------------------------------------------

/**
 * A walk-out the report cannot explain is a bug the student experiences as
 * an unexplained ending. Two things have to be true, and BOTH were false
 * before quick-007:
 *
 *   (a) the new cause has a label — `CAUSE_LABELS` is keyed by
 *       `DisengagementCause`, so a missing key renders `undefined` in the
 *       episode list rather than failing loudly;
 *   (b) the panel is actually MOUNTED for interview reports. It was wired
 *       into pitch and deck chrome only, so `general`/`technical`/
 *       `early-career` would have recorded timecoded causes that no surface
 *       ever rendered — the same "read by nothing" failure as the registry
 *       prompt trap.
 */
console.log("\n11. Report surface: the new cause is labelled AND rendered");
{
  check(
    "non_answer has a CAUSE_LABELS entry",
    typeof DISENGAGEMENT_CAUSE_LABELS.non_answer === "string" &&
      DISENGAGEMENT_CAUSE_LABELS.non_answer.length > 0,
  );

  // Every cause needs a label, not just the new one.
  const unlabelled = DISENGAGEMENT_CAUSES.filter(
    (cause) => typeof DISENGAGEMENT_CAUSE_LABELS[cause] !== "string",
  );
  check(
    `every DISENGAGEMENT_CAUSE has a label (missing: ${unlabelled.join(", ") || "none"})`,
    unlabelled.length === 0,
  );

  // Observable register: the panel describes the transcript, never the
  // candidate's ability. "could not answer" would be a judgment.
  check(
    "the non_answer label stays observable, not interpretive",
    !/could not|unable|failed|incompetent|bad/i.test(
      DISENGAGEMENT_CAUSE_LABELS.non_answer,
    ),
    DISENGAGEMENT_CAUSE_LABELS.non_answer,
  );

  const chromeSource = readFileSync(
    resolve(import.meta.dirname, "../components/practice/ReportChrome.tsx"),
    "utf8",
  );
  const interviewChrome = chromeSource.match(
    /const INTERVIEW_CHROME: ReportChrome = \{[\s\S]*?\n\};/,
  );
  check("INTERVIEW_CHROME is still declared", interviewChrome !== null);
  check(
    "INTERVIEW_CHROME mounts DisengagementDeclinePanel, so a walk-out is explainable",
    /DisengagementDeclinePanel/.test(interviewChrome?.[0] ?? ""),
  );
}

// ---------------------------------------------------------------------------
// 12. THE ELEVATOR FIX — hostility must count, boredom must not change
// ---------------------------------------------------------------------------

/**
 * `pitch-elevator` declared no weight profile, so it inherited
 * `DEFAULT_DISENGAGEMENT_WEIGHTS`, where `hostility` is 0. Four turns of
 * abuse measured 0.450 — identical to four turns of bland chatter, and below
 * the 0.5 threshold. Hostility was invisible.
 *
 * The risk in fixing it is REGRESSION, not under-reach: this type's whole
 * purpose is that a boring pitch gets walked out on, and the threshold (0.5)
 * carries recorded live-UAT provenance (commit `524544e`, 0.72 -> 0.5) that
 * this change deliberately does not touch. So the fix is asserted two ways:
 * hostility now crosses, AND every boredom/strong-pitch fixture still scores
 * EXACTLY what the inherited baseline scored.
 */
console.log("\n12. The elevator fix: hostility counts, boredom is unchanged");
{
  const policy = getEngineType("pitch-elevator")!.terminationPolicy;
  const weights = policy.disengagementWeights;
  const threshold = policy.disengagementThreshold ?? 0.5;

  check("pitch-elevator now declares its OWN weight profile", weights != null);

  const WEIGHT_KEYS = [
    "budgetPressure",
    "turnCountPressure",
    "repeatedResponse",
    "shortResponseStreak",
    "noCommonGround",
    "hostility",
    "severeContent",
    "positionUnacknowledged",
    "stonewalling",
    "nonAnswer",
  ] as const;

  const sum = WEIGHT_KEYS.reduce(
    (total, key) => total + ((weights as Record<string, number>)?.[key] ?? 0),
    0,
  );
  check(
    `elevator weights sum to exactly 1.0 (got ${sum.toFixed(3)})`,
    Math.abs(sum - 1) < EPS,
  );
  check(
    "elevator hostility weight is NON-ZERO (the defect)",
    ((weights as Record<string, number>)?.hostility ?? 0) > 0,
  );
  check(
    "elevator threshold is UNCHANGED at 0.5 (live-UAT provenance, commit 524544e)",
    threshold === 0.5,
  );

  const HOSTILE =
    "You are completely incompetent and you clearly did not listen to a word I said, this is pathetic.";
  const BLAND =
    "So anyway, we do logistics software for mid-market carriers and it's going well.";
  const TERSE = "Yeah.";
  const TAILORED =
    "We cut dwell time 18% for mid-market carriers. You mentioned driver retention is your priority — that's the same root cause, highly relevant. Could I send a one-pager?";

  function pitchValue(turns: string[], profile: Partial<DisengagementWeights> | null | undefined) {
    const transcript = turns.flatMap((turn) => [
      { role: "assistant" as const, content: "Mm hm?" },
      { role: "user" as const, content: turn },
    ]);
    const derived = computeDisengagementOverTranscript({
      transcript,
      elapsedSeconds: 60,
      // null, like the real type: this is why budgetPressure is a dead term.
      budgetSeconds: null,
      assistantTurnCount: turns.length,
      weights: profile ?? undefined,
      threshold,
    });
    const reason =
      derived.crossed || derived.severe
        ? resolveWalkOutReason({
            policy,
            dominantCauses: derived.dominantCauses,
            severe: derived.severe,
          })
        : null;

    return { value: derived.value, crossed: derived.crossed, reason };
  }

  // THE FIX: abuse now ends a pitch, and is recorded as conduct rather than
  // as the listener losing interest.
  const twoHostile = pitchValue(Array(2).fill(HOSTILE), weights);
  check(
    "2 hostile turns now cross (was 0.450, never crossed)",
    twoHostile.crossed && twoHostile.value > threshold + 0.05,
    JSON.stringify(twoHostile),
  );
  check(
    "a hostility-driven elevator walk-out records offensive_content, NOT lost_interest",
    twoHostile.reason === "offensive_content",
    JSON.stringify(twoHostile),
  );

  // But ONE sharp remark is not a pattern and must not end a pitch.
  const oneHostile = pitchValue([HOSTILE], weights);
  check(
    "a single sharp remark still does NOT end a pitch",
    !oneHostile.crossed,
    JSON.stringify(oneHostile),
  );

  // NO REGRESSION: the boredom path and a good pitch must be bit-identical
  // to the inherited baseline this type shipped with.
  const BASELINE_EQUIVALENT: Array<[string, string[]]> = [
    ["6 bland", Array(6).fill(BLAND)],
    ["10 bland", Array(10).fill(BLAND)],
    ["16 bland", Array(16).fill(BLAND)],
    ["3 tailored", Array(3).fill(TAILORED)],
    ["10 tailored", Array(10).fill(TAILORED)],
  ];
  for (const [label, turns] of BASELINE_EQUIVALENT) {
    const now = pitchValue(turns, weights);
    const before = pitchValue(turns, DEFAULT_DISENGAGEMENT_WEIGHTS);
    check(
      `${label}: value and crossing IDENTICAL to the inherited baseline (${before.value.toFixed(3)})`,
      Math.abs(now.value - before.value) < EPS && now.crossed === before.crossed,
      `now=${JSON.stringify(now)} baseline=${JSON.stringify(before)}`,
    );
  }

  // A terse pitch must still be walked out on — the margin shrinks, so this
  // guards the direction rather than the exact number.
  const terse = pitchValue(Array(8).fill(TERSE), weights);
  check(
    "a terse pitch still crosses (the boredom walk-out survives)",
    terse.crossed && terse.reason === "lost_interest",
    JSON.stringify(terse),
  );

  // Trap 3 again, for this type: every mapped cause must be declared.
  const map = (policy.avatarEndReasonByCause ?? {}) as Record<string, string>;
  const undeclared = Object.entries(map).filter(
    ([, reason]) => !policy.avatarEndReasons.includes(reason),
  );
  check(
    "every elevator avatarEndReasonByCause value is declared in avatarEndReasons",
    undeclared.length === 0,
    JSON.stringify(undeclared),
  );

  // The prompt must motivate the new weight. A weight the prompt never
  // teaches produces a listener who absorbs abuse politely.
  const elevatorPromptSource = readFileSync(
    resolve(import.meta.dirname, "../lib/pitch/elevator-prompts.ts"),
    "utf8",
  );
  check(
    "the elevator prompt now teaches conduct, not only engagement",
    /If the student turns on you/.test(elevatorPromptSource) &&
      /offensive_content/.test(elevatorPromptSource),
  );
  check(
    "the elevator prompt's reason vocabulary includes every declared reason",
    policy.avatarEndReasons.every((reason) =>
      elevatorPromptSource.includes(reason),
    ),
  );
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
