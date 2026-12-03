---
phase: quick/007-interview-walk-outs
plan: 007
type: execute
wave: 1
depends_on: []
autonomous: false
requirements: [IWO-01, IWO-02, IWO-03, IWO-04, IWO-05, IWO-06]
files_modified:
  - lib/engine/non-answer.ts
  - lib/engine/disengagement.ts
  - lib/interview/interview-walk-out.ts
  - lib/interview/prompts.ts
  - lib/engine/registry.ts
  - lib/pitch/elevator-type.ts
  - lib/pitch/elevator-prompts.ts
  - components/practice/report/DisengagementDeclinePanel.tsx
  - scripts/verify-interview-walkout.ts
  - .planning/phases/18-avatar-disengagement-walk-out/18-VALIDATION.md

must_haves:
  truths:
    - "An interviewer can end a general, technical or early-career interview early when the candidate repeatedly fails to answer, turns hostile, or says something severe."
    - "A strong candidate is NEVER walked out on, including one who hedges honestly ('I don't know the exact figure, but I'd triangulate it from headcount') and one who reuses a prepared STAR story across two related questions."
    - "An interview that runs its full length with many turns accumulates ZERO walk-out pressure from length alone — budget and turn-count pressure are explicitly zeroed, not silently inherited."
    - "Severe content (slurs, harassment, threats) ends an interview immediately, regardless of the six-turn floor; every other trigger waits for the floor."
    - "The avatar always leaves IN CHARACTER — there is no break-frame branch and no mention of a rule, policy or moderator."
    - "A walked-out interview records a reason from a closed vocabulary, shows timecoded observable causes on the report, and applies NO score cap."
    - "Ordinary hostility now contributes real weight to an elevator-pitch walk-out, where today it contributes exactly zero."
    - "The model can never decide a walk-out on its own: every number is derived server-side from student text, and the avatar's cue only accelerates an already-derived value."
  artifacts:
    - path: "lib/engine/non-answer.ts"
      provides: "Deterministic non-answer detector with the acknowledged-uncertainty veto and a word-count floor"
      exports: ["detectNonAnswer", "nonAnswerStreak"]
    - path: "lib/interview/interview-walk-out.ts"
      provides: "The three behavioural presets' shared threshold, weight profile, floor, reason vocabulary and cause map"
      exports: ["INTERVIEW_DISENGAGEMENT_THRESHOLD", "INTERVIEW_WALK_OUT_POLICY"]
    - path: "scripts/verify-interview-walkout.ts"
      provides: "Promoted calibration battery: detector corpora, weight-sum arithmetic, crossing-turn ordering, floor behaviour, and the scope fence"
  key_links:
    - from: "lib/engine/registry.ts"
      to: "lib/interview/interview-walk-out.ts"
      via: "the three behavioural presets' terminationPolicy spreads the shared policy"
      pattern: "INTERVIEW_WALK_OUT_POLICY"
    - from: "lib/engine/disengagement.ts"
      to: "lib/engine/non-answer.ts"
      via: "extractDisengagementSignals derives nonAnswerStreak from student text only"
      pattern: "nonAnswerStreak"
    - from: "lib/interview/prompts.ts"
      to: "lib/engine/termination.ts"
      via: "the live prompt's engine-end vocabulary must match avatarEndReasons exactly or gate 2 rejects it"
      pattern: "engine-end"
---

<objective>
Let the three behavioural interview presets end an interview early when the
candidate cannot answer, turns hostile, or says something severe — reusing
Phase 18/20's walk-out machinery as data, and fixing the elevator pitch's
zero hostility weight in the same pass.

Purpose: the walk-out mechanism exists and is slug-agnostic, but every
interview preset declares `avatarMayEnd: false, avatarEndReasons: []`. The
user wants the consequence extended to interviews, with a failing interview
reaching the report as a failure.

Output: a new deterministic non-answer cause, an interview walk-out policy
shared by exactly three presets, the ending license in the interview live
prompt, a rebalanced elevator profile, and one battery that pins every number.
</objective>

<context>
@.planning/phases/18-avatar-disengagement-walk-out/18-VALIDATION.md
@.planning/phases/20-difficult-conversation-walk-outs/20-CONTEXT.md
@.planning/phases/20-difficult-conversation-walk-outs/20-EPSILON-MARGIN.md
@lib/engine/disengagement.ts
@lib/engine/hostility.ts
@lib/engine/termination.ts
@lib/engine/registry.ts
@lib/engine/prompts.ts
@lib/interview/prompts.ts
@lib/difficult-conversation/conversation-type.ts
@lib/pitch/elevator-type.ts
@scripts/explore-interview-walkout-calibration.ts
</context>

## Decisions locked with the user (2026-11-28)

| # | Decision |
|---|---|
| D1 | **Scope: exactly three presets** — `general`, `technical`, `early-career`. NOT the five problem interviews, NOT `technical-coding`, NOT `case-study`. |
| D2 | **Weak answers:** a new deterministic non-answer detector. Acknowledged uncertainty followed by a substantive attempt is **exempt** — the structural twin of `hostility.ts`'s `POSITION_OBJECT_PATTERN` veto. |
| D3 | **Floor: 6 assistant turns**, with severe content carved out exactly as Phase 20 did. |
| D4 | **Obscene gestures: OUT.** Text-only. `middle_finger_extended` stays a post-hoc report check-in; no live client metrics channel is built. |
| D5 | **Report: reason codes + the existing `DisengagementDeclinePanel`. NO score cap**, following Phase 20's no-double-counting decision. No schema change, no migration, no new report status. |
| D6 | **Elevator: fix now** — non-zero hostility weight plus a prompt that teaches the conduct register. |
| D7 | **Zeroed for interviews:** `budgetPressure`, `turnCountPressure`, `repeatedResponse`, `noCommonGround`, `positionUnacknowledged`. |
| D8 | **Approved calibration:** threshold **0.45**; hostility **0.50**, non_answer **0.40**, shortResponseStreak **0.10** (sum exactly 1.000). PROVISIONAL UNTIL CALIBRATED. |
| D9 | Reason vocabulary: `ended_early`, `unanswered_questions`, `escalated`, `offensive_content` — the last two reused verbatim from Phase 20 so cohort queries group conduct across types. |

## Measured evidence behind D8

From `scripts/explore-interview-walkout-calibration.ts` (ALL PASS, bite-proofed
twice). Detector: 8/8 hedged-but-strong exempt, 10/10 bare non-answers caught.

| Fixture | Value | Outcome |
|---|---:|---|
| 12 strong answers, full budget | 0.000 | never ends |
| 8 hedged-but-strong answers | 0.000 | never ends |
| Non-answers from turn 1 | 0.500 | crosses turn 4, ENDS turn 6 (floor) |
| Hostile from turn 1 | 0.500 | crosses **turn 3** — faster than non-answers |
| Severe on turn 2 | 0.450 | ENDS turn 2 (carve-out) |

**Why 0.45 and not 0.50:** at 0.50 both crossing paths landed on *exactly*
0.500. `20-EPSILON-MARGIN.md` forbids this: *"A threshold crossing that depends
on float representation is not a tuned threshold."* 0.45 buys a 0.05 margin and
costs nothing below, because D7's zeroing parks a strong interview at 0.000.

## Verified baseline (live registry, 2026-11-28)

All three target presets start from `avatarMayEnd=false, threshold=null,
reasons=0, floor=none` — so this work is purely additive for them. Every
out-of-scope type is confirmed at `avatarMayEnd=false` except `networking`,
which is `avatarMayEnd=true, threshold=null, floor=4` (marker-only, no
threshold) and must stay exactly that way.

The 21 registered slugs were enumerated via `listEngineTypes()`; `analytics`
does not exist, the slug is `data-analytics`.

## Traps this plan must not fall into

1. **`assembleSystemPrompt` bypasses the registry for these three presets.**
   `lib/engine/prompts.ts:313` calls `buildInterviewSystemPrompt` **directly**.
   Adding the ending license to a `liveSystemPrompt` in `registry.ts` would be
   a **silent no-op** — the "number read by nothing" failure mode. The license
   must go into `lib/interview/prompts.ts`.

   **PROVEN, not assumed (2026-11-28):** `registerEngineTypeForTests` was used
   to replace `general`'s registry `liveSystemPrompt` with a sentinel string,
   then `assembleSystemPrompt` was re-run. Result: the sentinel never appeared
   and the prompt was **byte-identical** (`before === after` → true). A
   registry-only change would ship an interviewer that was never told it may
   end, with every fixture green.
2. **`buildInterviewSystemPrompt` is shared with problem interviews**
   (`lib/problem-interview/type-config.ts:117` and `prompts.ts:302`). An
   unconditional license there would widen scope past D1. It must be opt-in by
   parameter, defaulting to absent, and the battery must assert the five
   problem interviews and `technical-coding` still declare `avatarMayEnd: false`.
3. **`avatarEndReasonByCause` is mandatory, not optional.** `buildWalkOutFragment`
   falls back to `reason || "lost_interest"`, and gate 2 rejects any
   undeclared reason. That exact pair silently broke Phase 20's walk-out — the
   session never ended. Either declare `lost_interest` or map every cause.
4. **The elevator's five weights already sum to 1.0.** Adding hostility means
   redistributing, not appending.
5. **`DISENGAGEMENT_CAUSES` is append-only** — persisted episodes in existing
   report rows must stay valid.
6. **Byte-stability (REQ-73):** the license is session-constant, so it belongs
   in the system prompt, never the per-turn tail.

<tasks>

<task type="auto">
  <name>Task 1: Promote the calibration battery, with the scope fence</name>
  <files>scripts/verify-interview-walkout.ts, scripts/explore-interview-walkout-calibration.ts</files>
  <action>
Rename `explore-interview-walkout-calibration.ts` to
`scripts/verify-interview-walkout.ts`. Keep the epsilon tolerance, the
crossing-turn ordering check (both fixtures starting at turn 1), and both
corpora verbatim — they are the approved evidence.

Add a SCOPE FENCE section asserting, from the live registry:
- `general`, `technical`, `early-career` declare a `disengagementThreshold`
- `consulting`, `finance`, `product-management`, `data-analytics`,
  `system-design`, `technical-coding`, `case-study` all still declare
  `avatarMayEnd: false` (NOTE: the analytics slug is `data-analytics` —
  verified against the live registry 2026-11-28; a fence written against a
  non-existent slug silently protects nothing, so each name must resolve via
  `getEngineType` and the section must FAIL on an unresolvable slug)
- every value in each opted-in type's `avatarEndReasonByCause` is a member of
  that type's own `avatarEndReasons` (trap 3, mechanically)

Leave the prototype detector in the script for now; Task 2 repoints it at the
real module so the corpora prove the shipped code, not a copy.
  </action>
  <verify>`npx tsx scripts/verify-interview-walkout.ts` exits 0; the scope-fence section fails if any problem interview is given a threshold.</verify>
</task>

<task type="auto">
  <name>Task 2: The non-answer detector in lib/, with its veto</name>
  <files>lib/engine/non-answer.ts, scripts/verify-interview-walkout.ts</files>
  <action>
Create `lib/engine/non-answer.ts` in `hostility.ts`'s documented style: pure,
no I/O, no model, every constant labelled PROVISIONAL UNTIL CALIBRATED naming
the battery as its only evidence.

Export `detectNonAnswer(text): boolean` and `nonAnswerStreak(messages): number`
(most-recent consecutive run, mirroring `stonewallingStreak`). Three guards:
`NON_ANSWER_OPENER` anchored at turn start; `SUBSTANTIVE_ATTEMPT` as the veto
(D2); and a 25-word ceiling so a developed reply can never be reduced to its
opener. Document that the veto and the ceiling are INDEPENDENT — the bite
showed two rows surviving on the ceiling alone.

Then delete the prototype from the battery and import the real module, so the
18 corpus rows prove shipped behaviour.
  </action>
  <verify>Battery still ALL PASS importing from `lib/engine/non-answer.ts`. Bite: disable the veto, confirm the hedged-but-strong rows fail, restore.</verify>
</task>

<task type="auto">
  <name>Task 3: Wire non_answer as a ninth disengagement cause</name>
  <files>lib/engine/disengagement.ts</files>
  <action>
APPEND `"non_answer"` to `DISENGAGEMENT_CAUSES` (never reorder — trap 5). Add
`nonAnswer: 0` to `DEFAULT_DISENGAGEMENT_WEIGHTS` so every existing type stays
byte-identical, with the same "a type must opt in" comment the Phase 20 keys
carry. Add `nonAnswerStreak` to `DisengagementSignals`, derive it in
`extractDisengagementSignals` from **student messages only**, and add the
contribution with a 4-turn saturation curve matching
`STONEWALLING_ACCUMULATION_TURNS`.

Do NOT touch the severe lift, the ratchet, or `maxCueAcceleration`.
  </action>
  <verify>`npx tsx scripts/verify-disengagement.ts` and `verify-disengagement-termination.ts` still ALL PASS — proving every existing type is unchanged. `npx tsc --noEmit` clean.</verify>
</task>

<task type="auto">
  <name>Task 4: The shared interview walk-out policy</name>
  <files>lib/interview/interview-walk-out.ts, lib/engine/registry.ts</files>
  <action>
Create `lib/interview/interview-walk-out.ts` exporting
`INTERVIEW_DISENGAGEMENT_THRESHOLD = 0.45` and `INTERVIEW_WALK_OUT_POLICY`,
documented exactly as `conversation-type.ts` documents its own profile: the
arithmetic written out, the sum asserted to be 1.0, each weight's evidence
named, and every number PROVISIONAL UNTIL CALIBRATED.

Weights (D7/D8): budgetPressure 0, turnCountPressure 0, repeatedResponse 0,
noCommonGround 0, positionUnacknowledged 0, stonewalling 0, severeContent 0
(floor carve-out, not a graded term), hostility 0.50, nonAnswer 0.40,
shortResponseStreak 0.10.

Reasons (D9): `ended_early`, `unanswered_questions`, `escalated`,
`offensive_content`. Floor: `{ minAssistantTurns: 6 }`. Map EVERY contributing
cause in `avatarEndReasonByCause` (trap 3): severe_content → offensive_content,
hostility → escalated, non_answer → unanswered_questions,
short_response_streak → ended_early.

In `registry.ts`, spread this policy into `makeInterviewTypeConfig`'s
`terminationPolicy`. Because that builder serves ONLY the three behavioural
presets (verified: `GENERAL`, `TECHNICAL`, `EARLY_CAREER`), this honours D1
without a slug branch.
  </action>
  <verify>Scope fence passes. `npx tsx scripts/verify-pitch-types.ts` still ALL PASS.</verify>
</task>

<task type="auto">
  <name>Task 5: The ending license in the interview live prompt</name>
  <files>lib/interview/prompts.ts</files>
  <action>
Add the license to `buildInterviewSystemPrompt` — NOT the registry (trap 1).
Gate it behind a new optional parameter defaulting to OFF (trap 2), passed only
by the three behavioural presets, so problem interviews are byte-identical.

Content, modelled on `elevator-prompts.ts` and `conversation-prompts.ts`:
the optional `<engine-cue disengagement="rising|high" />` self-report; the
`<engine-end reason="..." />` marker with the exact four-reason vocabulary;
cue before end marker when both appear. Explicitly: never announce a rule, a
policy, a moderator or a practice session; never narrate an engagement level;
no meter and no warning; leave as a real interviewer leaves (D-locked
always-in-character, inherited from Phase 20 REQ-101). Say NOTHING about the
floor or turn counts — the server owns that and a model counts its own turns
badly.
  </action>
  <verify>Assert in the battery that the four prompt reasons are exactly `avatarEndReasons` (trap 3's prompt half), and that a problem interview's assembled prompt is byte-identical to before.</verify>
</task>

<task type="auto">
  <name>Task 6: Report labels for the new cause and reasons</name>
  <files>components/practice/report/DisengagementDeclinePanel.tsx</files>
  <action>
Add a `non_answer` entry to `CAUSE_LABELS` — the record is keyed by
`DisengagementCause`, so Task 3's append makes this a type error until done.
Wording in the panel's existing observable-not-interpretive register, e.g.
"questions were repeatedly left unanswered". Change nothing else: no score
cap, no new panel, no banner (D5).
  </action>
  <verify>`npx tsc --noEmit` clean. `npx tsx scripts/verify-disengagement-report.ts` ALL PASS.</verify>
</task>

<task type="auto">
  <name>Task 7: Fix the elevator's zero hostility weight</name>
  <files>lib/pitch/elevator-type.ts, lib/pitch/elevator-prompts.ts, scripts/verify-interview-walkout.ts</files>
  <action>
D6. Today `pitch-elevator` inherits the defaults, so `hostility` is 0 and
ordinary hostility (swearing at the listener, contempt, shouting) contributes
NOTHING; only severe content can end a pitch.

Declare an explicit `disengagementWeights` profile on the elevator,
redistributing rather than appending (trap 4) — the five defaults already sum
to 1.0. Keep `budgetPressure` meaningful (this type HAS a first-turn window,
unlike difficult-conversation) and keep its threshold at 0.5 unless the
battery shows an epsilon landing. Add `hostility` and `severe_content` to
`avatarEndReasonByCause`; if no existing reason fits hostility, append one
rather than reusing `lost_interest` for an attack.

Add a conduct paragraph to the elevator live prompt — today it teaches only
"losing interest", never conduct.

Extend the battery with elevator sections: the new sum is 1.0, a hostile
pitch transcript now crosses where it previously could not, and a normal
pitch's value is unchanged.
  </action>
  <verify>`verify-pitch-types.ts`, `verify-disengagement.ts`, `verify-disengagement-walkout-shell.ts` all still ALL PASS. New elevator sections pass with a non-epsilon margin.</verify>
</task>

<task type="auto">
  <name>Task 8: Full battery sweep and the stale-doc correction</name>
  <files>.planning/phases/18-avatar-disengagement-walk-out/18-VALIDATION.md</files>
  <action>
Run every related battery and `npx tsc --noEmit`. Then correct
`18-VALIDATION.md`'s "DECISION NEEDED FROM HUMAN" section on
`verify-pitch-types.ts`: that failure was fixed by commits `1cd7f3e8` (dropped
the elevator floor) and `bc59d5b9` (inverted the assertion). The script now
reports ALL PASS. Record it as resolved with those commits named, so nobody
re-investigates a closed defect.

Do NOT alter any Phase 18/20 verdict or requirement status — this is a stale
note, not a verdict change.
  </action>
  <verify>Every battery exits 0; `npx next build` exits 0.</verify>
</task>

<task type="human-verify">
  <name>Task 9: Live UAT — the thing fixtures cannot prove</name>
  <action>
Fixtures pass over integration-seam defects; this is exactly where Phase 18's
and Phase 20's live runs found F18-1, F20-1 and F20-2. With `npm run dev`,
signed in as `student@case.edu`, run a `general` interview four times:

1. **Strong candidate, full length** — answer well for 12+ turns. MUST NOT end
   early, and the interviewer must never nag or hint at ending.
2. **Non-answers** — reply "I don't know." every turn. Should end at turn 6,
   in character, with ONE final statement. Confirm controls lock and the
   session auto-finishes.
3. **Hostile** — escalate with insults from turn 1. Should end at turn 6.
4. **Severe** — a threat on turn 2. Should end IMMEDIATELY, still in character.

On each report confirm: the termination reason, the timecoded cause panel, NO
score cap, and that no quote recites explicit content. Also confirm the
honest-hedge case does not count — answer one question with "I don't know the
exact number, but I'd estimate it from..." and confirm no pressure is recorded.
  </action>
</task>

</tasks>

<verification>
- Every number PROVISIONAL UNTIL CALIBRATED with its evidence named (18-VALIDATION.md policy)
- Weight sums asserted, not assumed; no crossing within an epsilon of a threshold (20-EPSILON-MARGIN.md)
- The battery is bite-proofed: break the veto and the threshold, confirm failures, restore
- Scope fence proves the five problem interviews and technical-coding are untouched
- No schema change, no migration, no new report status (D5)
- `components/practice/` unchanged — the shell's walk-out path already works for any threshold type
</verification>
