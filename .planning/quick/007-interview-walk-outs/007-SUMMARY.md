---
phase: quick/007-interview-walk-outs
plan: 007
status: code-complete-pending-uat
date: 2026-11-28
requirements: [IWO-01, IWO-02, IWO-03, IWO-04, IWO-05, IWO-06]
---

# 007 — Interview walk-outs, and the elevator's invisible hostility

## What shipped

The three behavioural interview presets (`general`, `technical`,
`early-career`) can now end an interview early when the candidate repeatedly
fails to answer, turns hostile, or says something severe. `pitch-elevator`'s
hostility weight — previously zero, so abuse literally could not register —
is fixed in the same pass.

Eight tasks, all verified. Task 9 (live UAT) is human-only and outstanding.

| # | Change | Files |
|---|---|---|
| 1 | Battery promoted + SCOPE FENCE | `scripts/verify-interview-walkout.ts` |
| 2 | Non-answer detector with veto + independent ceiling | `lib/engine/non-answer.ts` |
| 3 | `non_answer` appended as 9th cause, default weight 0 | `lib/engine/disengagement.ts` |
| 4 | Shared walk-out policy, spread into 3 presets | `lib/interview/interview-walk-out.ts`, `lib/engine/registry.ts` |
| 5 | Ending license, opt-in, at the REAL call site | `lib/interview/prompts.ts`, `lib/engine/prompts.ts` |
| 6 | Cause label **and the panel mount** | `DisengagementDeclinePanel.tsx`, `ReportChrome.tsx` |
| 7 | Elevator hostility weight + conduct prompt | `lib/pitch/elevator-type.ts`, `lib/pitch/elevator-prompts.ts` |
| 8 | Sweep, build, stale-doc correction | `18-VALIDATION.md` |
| — | **Repaired a pre-existing crash** (see below) | `verify-disengagement-walkout-shell.ts` |

## Verification

`scripts/verify-interview-walkout.ts`: **125 passing checks, ALL PASS**, in 12
sections. All 9 related batteries pass, `npx tsc --noEmit` is clean, and
`npx next build` exits 0.

Measured behaviour, driven through the REAL
`computeDisengagementOverTranscript` -> `resolveWalkOutReason` ->
`resolveTermination` chain reading `general`'s policy from the live registry
(section 9 — sections 1-7 only measure local constants, which is not the same
claim):

| Fixture | Value | Crosses | Ends | Recorded reason |
|---|---:|---:|---:|---|
| 12 strong answers | 0.000 | — | never | — |
| honest hedge, then strong | 0.000 | — | never | — |
| 8 bare non-answers | 0.500 | turn 4 | **turn 6** | `unanswered_questions` |
| 5 bare non-answers | 0.500 | turn 4 | **never** (floor holds) | — |
| 8 hostile turns | 0.500 | turn 3 | **turn 6** | `escalated` |
| severe on turn 2 | 0.450 | turn 2 | **turn 2** (carve-out) | `offensive_content` |

Detector corpora: 8/8 hedged-but-strong answers exempt, 10/10 bare
non-answers caught.

**Bite-proofed** — four independent sabotages, each caught, each restored:
disable the veto (7 failures), floor to 99 (5), unmap `non_answer` (4), zero
the hostility weight (1). Restored: ALL PASS.

## Three traps caught before they shipped

**1. A registry-only prompt change is a silent no-op — proven, not assumed.**
`assembleSystemPrompt` (`lib/engine/prompts.ts:313`) calls
`buildInterviewSystemPrompt` DIRECTLY for these three presets. Replacing the
registry's `liveSystemPrompt` with a sentinel via `registerEngineTypeForTests`
produced a **byte-identical** prompt (`before === after` -> true). The license
is therefore in `lib/interview/prompts.ts`, gated by an opt-in `mayEndEarly`
derived from `terminationPolicy.avatarMayEnd` — never a hardcoded slug list,
so the prompt and the server's gates cannot disagree.

**2. The report panel was never mounted for interviews.** `CAUSE_LABELS`
needed the new key, but `INTERVIEW_CHROME` had no `extras.above` at all:
`DisengagementDeclinePanel` was wired into pitch and deck chrome only. A
walked-out interview would have recorded timecoded causes that **no surface
rendered** — the same "read by nothing" failure as trap 1, one layer up. Now
mounted, and asserted.

**3. The elevator defect was worse than described.** Four turns of sustained
abuse measured **0.450 with causes `[repeated_response, no_common_ground]` —
the identical 0.450 as four turns of bland chatter**, and under the 0.5
threshold, so neither ended. Hostility was not underweighted; it was
invisible.

## The elevator fix: chosen by measurement, not judgement

Four candidate profiles were measured against the inherited baseline. The
shipped one reproduces the baseline's boredom path and strong-pitch numbers
**exactly**, so the walk-out this type exists for is untouched:

| Fixture | Baseline | Shipped | Verdict |
|---|---:|---:|---|
| 6 bland | 0.475 | 0.475 | identical, no cross |
| 10 bland | 0.525 | 0.525 | identical, crosses |
| 16 bland | 0.550 | 0.550 | identical, crosses |
| 3 tailored | 0.250 | 0.250 | identical, no cross |
| 10 tailored | 0.325 | 0.325 | identical, no cross |
| 1 hostile | 0.000 | 0.133 | still no cross (one remark is not a pattern) |
| 2 hostile | 0.450 | **0.717** | **now crosses — the fix** |
| 3 hostile | 0.450 | **0.850** | **now crosses — the fix** |

Two corrections made along the way:

- **I was wrong in my own first comment** about `budgetPressure`. The
  elevator's `timeBudget.totalSeconds` is `null`; the 60-second figure is
  `firstTurnWindowSeconds`, a separate mechanism that does not feed that
  term. So it is a DEAD weight, as in difficult-conversation, and its
  inherited 0.25 is what funds hostility. My first draft gave it 0.2.
- **The threshold stays 0.5.** It carries recorded live-UAT provenance
  (commit `524544e` lowered it 0.72 -> 0.5) and was not this change's to
  retune. An earlier candidate profile needed 0.45 to work; it was rejected
  for that reason.

## Repaired: a battery that had been crashing since Nov 16

`scripts/verify-disengagement-walkout-shell.ts` did an unguarded
`readFileSync` on `components/practice/panels/SessionSafetyPanel.tsx`, which
commit `28df2a04` DELETED (replaced by `ConversationEndControls`;
`hideDefaultEndControl` lost its last caller). It crashed with ENOENT, so
**sections 8(e) through 12 never ran** — including the three UAT regression
guards for F18-1, F20-2 and Strict Mode auto-finish, which protect the exact
machinery this task extends. The exit code was a missing file, not a verdict.

Repointed at the new architecture (the guarantee it checks — one
always-visible exit, never disabled by walk-out state — still holds), and
`read()` now records a missing file as a FAILED CHECK rather than crashing.
Now ALL PASS.

## Two stale assertions corrected, not weakened

`verify-disengagement-termination.ts` asserted that the elevator had **no**
`avatarEndReasonByCause` and that `offensive_content` was undeclared for it —
i.e. it encoded the defect as expected behaviour. Both were updated to assert
the corrected intent, and in both cases the ORIGINAL property is still proven
by a new sibling assertion using a reason/cause that genuinely is undeclared.
Net +2 checks, nothing dropped.

## Calibration status — read before changing a number

Every constant is **PROVISIONAL UNTIL CALIBRATED**. 18-VALIDATION.md governs:
*"Do not retune thresholds, weights, or cue acceleration without explicit
human calibration approval."* The approval behind these values was granted by
the user on 2026-11-28 **against this battery's fixtures and nothing else** —
no live session, no human-labelled transcript. Per 12-TUNING.md that records
what the numbers rest on; it does not mean they are right.

Why the interview threshold is **0.45 and not 0.5**: both crossing paths
saturate at exactly 0.500, and `20-EPSILON-MARGIN.md` forbids resting a
decision on float representation. 0.45 buys a 0.05 margin and costs nothing,
because zeroing the five "working as designed" terms parks a strong candidate
at 0.000.

Why those five are zeroed: on the default profile a STRONG 12-turn candidate
reached 0.513 against a 0.5 threshold — 0.35 from budget and turn count alone,
plus 0.376 from legitimate STAR-story reuse. The best candidate in the battery
would have been walked out on for interviewing well.

## Outstanding

**Task 9 — live UAT. Not done; needs a human.** Fixtures pass over
integration-seam defects, which is exactly where Phase 18 and Phase 20 found
F18-1, F20-1 and F20-2 with fully green batteries. With `npm run dev` as
`student@case.edu`, run `general` four times: strong candidate (must NOT end),
non-answers (turn 6), hostile (turn 6), severe (turn 2, immediate). On each
report confirm the reason, the timecoded panel, no score cap, and no quote
reciting explicit content. Also confirm one honest hedge records no pressure.

**Known consequence of the no-score-cap decision.** A walked-out interview's
rubric scores come entirely from the evaluator's judgement. If a turn-6
walk-out still produces a report that reads as middling, the failure will not
land as a failure — and the fix would be a report-surface change, not a cap.
Worth watching during UAT.
