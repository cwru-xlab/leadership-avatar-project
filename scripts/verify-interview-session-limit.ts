/**
 * Issue #122 battery: interviews end at the length they advertise.
 *
 *   npx tsx scripts/verify-interview-session-limit.ts
 *
 * Pins: the phase arithmetic (Quick = 10 min / 5 q, 2-minute grace), the
 * marker extractor, the termination gate (accepted only on server evidence,
 * never a walk-out), the turn parser (marker stripped wherever it sits), the
 * scope (exactly the 8 length-advertising interviews), the prompt opt-in
 * (technical-coding byte-clean), and that a running session's per-turn tail
 * is unchanged.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { resolveTermination } from "../lib/engine/termination";
import { parseEngineTurn } from "../lib/engine/turn-control";
import { assembleSystemPrompt } from "../lib/engine/prompts";
import { resolveSessionConfig } from "../lib/engine/resolve";
import { getEngineType, listEngineTypes } from "../lib/engine/registry";
import { buildProgressBlock } from "../lib/interview/prompts";
import { initialProgress } from "../lib/interview/types";
import {
  BEHAVIOURAL_SESSION_LIMIT,
  INTERVIEW_COMPLETE_MARKER,
  INTERVIEW_COMPLETE_REASON,
  PROBLEM_SESSION_LIMIT,
  EARLY_CLOSE_FRACTION,
  countPlannedQuestions,
  extractCompletionMarker,
  resolveSessionLimit,
} from "../lib/interview/session-limit";

let failures = 0;
function check(label: string, ok: boolean, detail?: string) {
  if (ok) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const BEHAVIOURAL = ["general", "technical", "early-career"];
const PROBLEM = ["consulting", "product-management", "data-analytics", "finance", "system-design"];

console.log("\n1. Phase arithmetic — Quick (10 min / 5 questions), 2-minute grace");
{
  const quick = (elapsedSeconds: number, questionsAsked = 0) =>
    resolveSessionLimit({
      policy: BEHAVIOURAL_SESSION_LIMIT,
      elapsedSeconds,
      targetMinutes: 10,
      questionsAsked,
      targetQuestionCount: 5,
    });
  check("0s, 0 q → running", quick(0).phase === "running");
  check("599s, 4 q → running", quick(599, 4).phase === "running");
  const atTime = quick(600, 2);
  check("600s → wrap_up by time", atTime.phase === "wrap_up" && atTime.reachedBy === "time");
  check("719s → still wrap_up (inside grace)", quick(719).phase === "wrap_up");
  check("720s → overtime", quick(720).phase === "overtime");
  const atCount = quick(300, 5);
  check(
    "300s, 5 q asked → wrap_up by question count",
    atCount.phase === "wrap_up" && atCount.reachedBy === "questions",
  );
  check("question count never skips straight to overtime", quick(300, 9).phase === "wrap_up");
  check(
    "problem policy ignores the question count",
    resolveSessionLimit({
      policy: PROBLEM_SESSION_LIMIT,
      elapsedSeconds: 300,
      targetMinutes: 30,
      questionsAsked: 9,
      targetQuestionCount: 1,
    }).phase === "running",
  );
  check(
    "no policy → always running",
    resolveSessionLimit({ policy: null, elapsedSeconds: 99_999, targetMinutes: 10 }).phase ===
      "running",
  );
  check(
    "missing target → running",
    resolveSessionLimit({
      policy: BEHAVIOURAL_SESSION_LIMIT,
      elapsedSeconds: 99_999,
      targetMinutes: null,
    }).phase === "running",
  );
}

console.log("\n1b. Early-close window (user decision: >= 80% of time or questions)");
{
  const quick = (elapsedSeconds: number, questionsAsked = 0) =>
    resolveSessionLimit({
      policy: BEHAVIOURAL_SESSION_LIMIT,
      elapsedSeconds,
      targetMinutes: 10,
      questionsAsked,
      targetQuestionCount: 5,
    });
  check("fraction is 0.8", EARLY_CLOSE_FRACTION === 0.8);
  check("4 min, 2 q → a goodbye is ignored", quick(240, 2).closeAllowed === false);
  check("8 min (80% time) → goodbye accepted, still running", quick(480, 1).closeAllowed && quick(480, 1).phase === "running");
  check("4 of 5 questions (80%) → goodbye accepted", quick(120, 4).closeAllowed === true);
  check("3 of 5 questions → not yet", quick(120, 3).closeAllowed === false);
  check("wrap_up and overtime always allow it", quick(600).closeAllowed && quick(720).closeAllowed);
}

console.log("\n1c. Question counting from the transcript (follow-ups excluded)");
{
  const a = (content: string) => ({ role: "assistant", content });
  const u = (content: string) => ({ role: "user", content });
  // Real interviewer turns from the 2026-11-30 live UAT (markers dropped on
  // most turns; the marker count said 3 at turn 7). A person counts 5:
  // opening, conflict, failure, influence, ramp-up — turns 2, 3 and 6 are
  // follow-ups.
  const live = [
    a("Hi, thanks for joining. We'll cover your background, some behavioral stories, and the role, and you'll have time for questions at the end. To start, tell me a bit about yourself?"),
    u("x"),
    a("Thanks for sharing that example. Let's dive into how you work with others: Can you tell me about a time when you faced a conflict or disagreement within a team setting? What specific steps did you take to address the situation?"),
    u("x"),
    a("That's helpful context about your skills with ambiguous situations. Bringing it back to the question of team conflict: could you share a specific example of a disagreement or conflict within a team, what exact role you played, and what steps you personally took to help resolve it?"),
    u("x"),
    a("Thanks, but I'm looking for a story about a conflict or disagreement you experienced in a team setting—can you walk me through what happened, what you did, and what the outcome was? Please be as specific as you can."),
    u("x"),
    a("That example shows initiative and evidence gathering—thank you for walking me through it. Now, can you tell me about a time when you faced a failure or setback, either in a project or task? What happened, and what did you learn from that experience?"),
    u("x"),
    a("It's great to see how you responded to direct feedback. Can you share an example of when you had to lead or influence a group without having formal authority—maybe rallying others around a project or idea? What did you do to get people on board?"),
    u("x"),
    a("You mentioned pairing quieter interns with stronger modelers—what did you do specifically to create an environment where everyone contributed, and how did you handle any challenges within the team dynamic?"),
    u("x"),
    a("Thanks for sharing your perspective on implementation as a measure of success. In this kind of early-career, cross-industry role, how do you approach getting up to speed when you're assigned to an unfamiliar industry or function? What concrete steps would you take in your first couple of weeks to learn quickly?"),
    u("x"),
  ];
  const counted = countPlannedQuestions(live);
  check("live transcript counts 5 planned questions (3 follow-ups excluded)", counted === 5, `got ${counted}`);
  check(
    "the 5th question is only reached at the last turn (no early wrap-up)",
    countPlannedQuestions(live.slice(0, 14)) === 4,
    `got ${countPlannedQuestions(live.slice(0, 14))}`,
  );
  check(
    "inviting the candidate's questions is not counted",
    countPlannedQuestions([...live, a("Do you have any questions for me about the team or the role?")]) === 5,
  );
  check("a statement without a question counts nothing", countPlannedQuestions([a("Thanks, that's all from me. Goodbye.")]) === 0);
  const loop = [
    a("Tell me about a time you led a team?"),
    a("Could you give a specific example of leading a team?"),
    a("Can you be more specific about the team you led?"),
    a("Please be as specific as you can about that team?"),
  ];
  check("a third probe in a row counts as a new question (count never stalls)", countPlannedQuestions(loop) === 2);
  check(
    "distinct planned questions all count",
    countPlannedQuestions([
      a("Tell me about yourself?"),
      a("Describe a failure and what you learned?"),
      a("How do you handle ambiguity on a new project?"),
    ]) === 3,
  );
}

console.log("\n2. Marker extraction — stripped wherever it sits, never spoken");
{
  const trailing = extractCompletionMarker(
    `Thanks so much, it was great talking with you.\n<interview-turn kind="closing" />\n${INTERVIEW_COMPLETE_MARKER}`,
  );
  check("trailing marker detected", trailing.requested);
  check("trailing marker removed", !/engine-end/.test(trailing.cleanedText));
  const middle = extractCompletionMarker(
    `Thanks, goodbye. ${INTERVIEW_COMPLETE_MARKER}\n<interview-turn kind="closing" />`,
  );
  check("marker before the turn marker detected", middle.requested);
  check(
    "turn marker kept, completion marker removed",
    /<interview-turn kind="closing" \/>/.test(middle.cleanedText) &&
      !/engine-end/.test(middle.cleanedText),
  );
  const single = extractCompletionMarker(`Bye. <engine-end reason='interview_complete'/>`);
  check("single-quoted, no-space variant detected", single.requested);
  const walkOut = extractCompletionMarker(`I'll stop here. <engine-end reason="escalated" />`);
  check(
    "a walk-out marker is left for the walk-out parser",
    !walkOut.requested && /reason="escalated"/.test(walkOut.cleanedText),
  );
  const none = extractCompletionMarker("Tell me about a conflict you handled.");
  check("plain reply untouched", !none.requested && none.cleanedText === "Tell me about a conflict you handled.");
}

console.log("\n3. Termination gate — server evidence only, never a walk-out");
{
  const general = getEngineType("general")!.terminationPolicy;
  const consulting = getEngineType("consulting")!.terminationPolicy;
  const accepted = resolveTermination({
    policy: general,
    source: "avatar",
    reason: INTERVIEW_COMPLETE_REASON,
    assistantTurnCount: 2,
    disengagementValue: 0,
    sessionLimitReached: true,
  });
  check(
    "general: accepted at the limit, below the floor and threshold",
    accepted.ok && accepted.recordedReason === INTERVIEW_COMPLETE_REASON,
  );
  const early = resolveTermination({
    policy: general,
    source: "avatar",
    reason: INTERVIEW_COMPLETE_REASON,
    assistantTurnCount: 12,
    disengagementValue: 1,
    sessionLimitReached: false,
  });
  check(
    "general: rejected before the limit, even with high disengagement",
    !early.ok && early.reason === "session-limit-not-reached",
  );
  const problem = resolveTermination({
    policy: consulting,
    source: "avatar",
    reason: INTERVIEW_COMPLETE_REASON,
    sessionLimitReached: true,
  });
  check("consulting: accepted at the limit although avatarMayEnd is false", problem.ok);
  const problemWalkOut = resolveTermination({
    policy: consulting,
    source: "avatar",
    reason: "escalated",
    sessionLimitReached: true,
  });
  check("consulting: still cannot walk out (limit evidence is not a license)", !problemWalkOut.ok);
  const walkOutBelow = resolveTermination({
    policy: general,
    source: "avatar",
    reason: "unanswered_questions",
    assistantTurnCount: 8,
    disengagementValue: 0.1,
    sessionLimitReached: true,
  });
  check("general: limit evidence does not lift a walk-out over its threshold", !walkOutBelow.ok);
  const coding = getEngineType("technical-coding")!.terminationPolicy;
  check(
    "technical-coding: completion reason rejected (no session limit)",
    !resolveTermination({
      policy: coding,
      source: "avatar",
      reason: INTERVIEW_COMPLETE_REASON,
      sessionLimitReached: true,
    }).ok,
  );
}

console.log("\n4. Turn parser — the real parseEngineTurn path");
{
  const resolved = resolveSessionConfig("general", {});
  check("general config resolves", resolved.ok);
  if (resolved.ok) {
    const reply = `It was a real pleasure. Best of luck, and goodbye. ${INTERVIEW_COMPLETE_MARKER}\n<interview-turn kind="closing" />`;
    const reached = parseEngineTurn(reply, resolved.config, {
      previousProgress: initialProgress(),
      assistantTurnCount: 9,
      disengagementValue: 0,
      sessionLimitReached: true,
    });
    check(
      "at the limit: termination accepted",
      reached.termination?.reason === INTERVIEW_COMPLETE_REASON,
    );
    check(
      "spoken text carries no marker",
      !/<engine-end|<interview-turn/.test(reached.cleanedText) &&
        /goodbye\.$/.test(reached.cleanedText),
      JSON.stringify(reached.cleanedText),
    );
    const notReached = parseEngineTurn(reply, resolved.config, {
      previousProgress: initialProgress(),
      assistantTurnCount: 3,
      disengagementValue: 0,
    });
    check("before the limit (client parse): no termination", notReached.termination === null);
    check("before the limit: marker still stripped", !/<engine-end/.test(notReached.cleanedText));
  }
}

console.log("\n5. Scope — exactly the 8 length-advertising interviews");
{
  for (const slug of BEHAVIOURAL) {
    const policy = getEngineType(slug)?.terminationPolicy.sessionLimit;
    check(`${slug}: counts time AND questions`, policy?.countsQuestions === true);
  }
  for (const slug of PROBLEM) {
    const type = getEngineType(slug);
    check(`${slug}: resolves`, type !== undefined && type !== null);
    check(
      `${slug}: time-only limit, avatarMayEnd still false`,
      type?.terminationPolicy.sessionLimit?.countsQuestions === false &&
        type?.terminationPolicy.avatarMayEnd === false,
    );
  }
  const inScope = new Set([...BEHAVIOURAL, ...PROBLEM]);
  const leaked = listEngineTypes()
    .filter((type) => !inScope.has(type.slug) && type.terminationPolicy.sessionLimit != null)
    .map((type) => type.slug);
  check("no other type declares a session limit", leaked.length === 0, leaked.join(", "));
  for (const slug of [...inScope]) {
    const policy = getEngineType(slug)!.terminationPolicy;
    check(
      `${slug}: completion reason is NOT a walk-out reason`,
      !policy.avatarEndReasons.includes(INTERVIEW_COMPLETE_REASON),
    );
  }
}

console.log("\n6. Prompts — opt-in, and a running tail is unchanged");
{
  const opts = {
    language: { code: "en", name: "English" },
    resumeText: "",
    jobDescriptionText: "",
  } as unknown as Parameters<typeof assembleSystemPrompt>[1];
  // Problem interviews need a pinned question to assemble, so their builder
  // is checked at the source: it is the only builder they use.
  const problemSource = readFileSync(
    resolve(__dirname, "../lib/problem-interview/prompts.ts"),
    "utf8",
  );
  check(
    "problem-interview system prompt embeds the at-length paragraph",
    problemSource.includes("${SESSION_LIMIT_PROMPT_PARAGRAPH}"),
  );
  check(
    "problem-interview progress block uses the shared wrap-up lines",
    problemSource.includes("sessionLimitProgressLines(timing.sessionLimit)"),
  );
  for (const slug of BEHAVIOURAL) {
    const resolved = resolveSessionConfig(slug, {});
    if (!resolved.ok) {
      check(`${slug}: resolves`, false);
      continue;
    }
    const prompt = assembleSystemPrompt(resolved.config, opts);
    check(`${slug}: system prompt teaches the at-length marker`, prompt.includes(INTERVIEW_COMPLETE_MARKER));
  }
  const coding = resolveSessionConfig("technical-coding", {});
  if (coding.ok) {
    check(
      "technical-coding: prompt does not teach it",
      !assembleSystemPrompt(coding.config, opts).includes(INTERVIEW_COMPLETE_REASON),
    );
  }

  const progress = { ...initialProgress(), stage: "behavioral" as const, questionsAsked: 3 };
  const base = { elapsedMinutes: 4, targetMinutes: 10 };
  const without = buildProgressBlock(progress, base);
  const running = buildProgressBlock(progress, { ...base, sessionLimit: "running" });
  check("running tail is byte-identical to a tail with no limit field", without === running);
  const wrap = buildProgressBlock(progress, { ...base, sessionLimit: "wrap_up" });
  check(
    "wrap_up tail asks for the wrap-up and names the marker",
    /wrap up now/.test(wrap) && wrap.includes(INTERVIEW_COMPLETE_MARKER),
  );
  check(
    "wrap_up tail switches the turn marker to closing",
    /Marker for this turn: <interview-turn kind="closing" \/>/.test(wrap),
  );
  const over = buildProgressBlock(progress, { ...base, sessionLimit: "overtime" });
  check(
    "overtime tail makes this reply the goodbye",
    /This reply IS your closing goodbye/.test(over) && over.includes(INTERVIEW_COMPLETE_MARKER),
  );
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
