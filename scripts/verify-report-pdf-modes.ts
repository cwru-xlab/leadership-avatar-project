/**
 * Mode parity and privacy coverage for the PDF export.
 * Run: npx tsx scripts/verify-report-pdf-modes.ts
 *
 * `verify-interview-pdf.ts` owns the interview report, the shared sections and
 * the renderer's mechanics. This script owns the OTHER report families: that
 * each one has a static equivalent in the export, and — the half that matters
 * — that the things a downloadable artifact must not carry are absent.
 *
 * Every fixture here is SYNTHETIC and carries canaries: a private snapshot
 * field, an unrevealed exhibit, a model solution, a raw test fixture. A check
 * that asserts a canary is absent fails loudly the moment a section starts
 * reflecting stored JSON instead of reading a validated view.
 *
 * SEMANTIC, not geometric: every assertion reads text back out of the produced
 * PDF with pdfjs. Nothing here pins a coordinate.
 */
import { buildInterviewReportPdf } from "../lib/report/pdf";
import { loadPdfjs } from "../lib/pdfjs-node";
import {
  canExportReportPdf,
  isExportableInputKind,
  reportExportFilename,
} from "../lib/report/export-policy";
import { getReportChrome } from "../components/practice/ReportChrome";
import { ENGINE_TYPES } from "../lib/engine/registry";
import type { ReportDTO } from "../lib/report/dto";

let failures = 0;

function check(name: string, condition: boolean) {
  if (condition) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Canaries                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Each canary is planted on a field the export must never print. They are
 * distinctive strings rather than realistic prose so a leak is unmistakable.
 */
const CANARY = {
  resume: "CANARY_RESUME_TEXT_DO_NOT_EXPORT",
  jobDescription: "CANARY_JOB_DESCRIPTION_DO_NOT_EXPORT",
  hiddenPosition: "CANARY_HIDDEN_POSITION_DO_NOT_EXPORT",
  scenarioBackground: "CANARY_SCENARIO_BACKGROUND_DO_NOT_EXPORT",
  scenarioCriteria: "CANARY_SCENARIO_CRITERIA_DO_NOT_EXPORT",
  characterBrief: "CANARY_CHARACTER_BRIEF_DO_NOT_EXPORT",
  unrevealedExhibit: "CANARY_UNREVEALED_EXHIBIT_DO_NOT_EXPORT",
  referenceSolution: "CANARY_REFERENCE_SOLUTION_DO_NOT_EXPORT",
  hint: "CANARY_HINT_LADDER_DO_NOT_EXPORT",
  hiddenTest: "CANARY_HIDDEN_TEST_DO_NOT_EXPORT",
  testFixture: "CANARY_TEST_FIXTURE_VALUE",
  utterance: "CANARY_STUDENT_UTTERANCE_DO_NOT_EXPORT",
  personaHiddenFact: "CANARY_PERSONA_HIDDEN_FACT_DO_NOT_EXPORT",
  unknownOutcomeField: "CANARY_UNVETTED_OUTCOME_FIELD",
} as const;

/* -------------------------------------------------------------------------- */
/* Fixture scaffolding                                                         */
/* -------------------------------------------------------------------------- */

/** Metrics shared by every fixture: measured, so Delivery has rows. */
const METRICS = {
  cameraMode: "ON",
  visual: {
    eye_contact_pct: 68,
    camera_centered_pct: 84,
    face_presence_pct: 93,
    lighting_ok: true,
    posture_flags: [],
    coverage: { capture_offset_s: 0, listening_samples: 70 },
    observations: {
      phone_visible_seconds: 0,
      posture_shoulder_tilt_deg: null,
      posture_forward_head_offset: null,
      episodes: [],
    },
  },
  vocal: {
    words_per_minute: 131,
    filler_word_count: 3,
    filler_word_list: ["um"],
    pause_count: 2,
    volume_consistency: 0.77,
    coverage: { spoken_seconds: 420, spoken_turns: 9 },
  },
  visualUnscored: null,
  vocalUnscored: null,
};

const STRUCTURED = {
  overall_summary:
    "The session held a clear line throughout. Each claim was tied back to the listener's stated concern.",
  practice_next: "Open with the ask, then the evidence for it.",
  strengths: [
    {
      title: "Named the stake",
      detail: "The opening said what was at risk and for whom.",
      evidence: "Here is why this matters to your team.",
      source: "conversation",
    },
  ],
  growth_areas: [
    {
      title: "Close the loop",
      detail: "Several threads opened and were never resolved.",
      suggestion: "Summarize before moving on.",
      timecodes: ["04:02"],
      source: "conversation",
    },
  ],
  category_notes: {
    visual: "Framing stayed steady.",
    vocal: "Pace was even.",
    content: "The structure carried the argument.",
    behavioral: "Pushback was absorbed without defensiveness.",
  },
  rubric_notes: [{ item: "Content & structure", note: "Led with the point." }],
};

function fixture(overrides: Record<string, unknown>): ReportDTO {
  return {
    id: `pdf-modes-${String(overrides.typeSlug ?? "report")}`,
    status: "READY",
    title: null,
    turnCount: 12,
    scores: { visual: 4, vocal: 3, content: 4, behavioral: 4 },
    metrics: METRICS,
    checkIn: {},
    outcome: null,
    slideHighWaterMark: null,
    slideReveals: null,
    timeBudgetSeconds: null,
    terminationReason: null,
    terminationAtSeconds: null,
    reportStructured: STRUCTURED,
    reportMarkdown: null,
    failureReason: null,
    evalModel: "fixture",
    startedAt: "2026-12-01T12:00:00.000Z",
    completedAt: "2026-12-01T12:25:00.000Z",
    elapsedSeconds: 1500,
    ...overrides,
  } as unknown as ReportDTO;
}

/** One graded process-step result, in the shape `asProcessStepResults` wants. */
function step(key: string, status: string, note: string) {
  return {
    key,
    status,
    evidenceQuote: "",
    timecodeSeconds: 62,
    note,
  };
}

/* -------------------------------------------------------------------------- */
/* Fixtures, one per ReportChrome family                                       */
/* -------------------------------------------------------------------------- */

/**
 * Scenario / case study. Carries the brief, the author criteria and a
 * character brief — the export may print the case NAME, the cast's names and
 * roles, and that criteria applied. Nothing else.
 */
const scenarioReport = fixture({
  typeSlug: "case-study",
  input: {
    kind: "scenario",
    caseId: "case-fixture",
    caseName: "Clinic throughput review",
    background: CANARY.scenarioBackground,
    avatars: [
      {
        name: "Dana Whitfield",
        role: "Operations director",
        brief: CANARY.characterBrief,
      },
      { name: "Sam Ortiz", role: "Charge nurse" },
    ],
    criteria: CANARY.scenarioCriteria,
  },
});

/**
 * A problem interview, with an unrevealed exhibit and both private intake
 * fields planted on the snapshot.
 */
const problemReport = fixture({
  typeSlug: "consulting",
  input: {
    kind: "interview",
    interviewerAvatarId: null,
    interviewerName: "Priya Raman",
    resumeId: "resume-fixture",
    resumeText: CANARY.resume,
    industry: "Healthcare",
    roleTitle: "Strategy associate",
    difficulty: "Medium",
    targetMinutes: 25,
    targetQuestionCount: 5,
    interviewerPersona: null,
    jobDescriptionId: "jd-fixture",
    jobDescriptionText: CANARY.jobDescription,
    problem: {
      version: 1,
      questionId: "q-fixture",
      frameworkKey: "case-structure",
      selectedAt: "2026-12-01T12:00:00.000Z",
      question: {
        id: "q-fixture",
        title: "Regional clinic margin decline",
        prompt:
          "A three-site clinic group has lost four points of margin over two years. Find the driver.",
        family: "Profitability",
        difficulty: "Intermediate",
        source: "fixture",
      },
      framework: {
        key: "case-structure",
        label: "Case structure",
        source: "fixture",
        steps: [
          { key: "clarify", label: "Clarify the question", description: "" },
          { key: "structure", label: "Structure the problem", description: "" },
        ],
      },
      state: {
        stage: "analysis",
        fitFollowUpsUsed: 0,
        promptPosed: true,
        revealedExhibits: [],
        nudgedSteps: [],
        lastNudgedTurnIndex: null,
      },
      events: [],
      exhibits: [{ id: "ex-1", title: CANARY.unrevealedExhibit, kind: "table" }],
    },
  },
  outcome: {
    processSteps: [
      step("clarify", "hit", "Restated the question before working."),
      step("structure", "partly", "The branches overlapped."),
    ],
    [CANARY.unknownOutcomeField]: CANARY.unknownOutcomeField,
  },
});

/**
 * A courageous conversation that the character ended. `hiddenPosition` is
 * never snapshotted — it is planted here anyway, because a section that
 * reflected the raw input object would print it.
 */
const conversationReport = fixture({
  typeSlug: "difficult-conversation",
  terminationReason: "walked_out",
  terminationAtSeconds: 430,
  input: {
    kind: "difficult-conversation",
    conversationId: "dc-fixture",
    conversationTitle: "Missed handoffs",
    source: "seeded",
    role: "Team lead",
    studentRole: "Peer",
    situation: "Two handoffs were missed last week.",
    sharedBackstory: "You have worked together for two years.",
    hiddenPosition: CANARY.hiddenPosition,
    studentObjective: "Agree on a handoff checklist.",
    stakes: "A third miss escalates to the director.",
    difficulty: "guarded",
    avatarId: "avatar-fixture",
  },
  outcome: {
    objectiveStatus: "partially_met",
    objectiveNote: "A checklist was discussed but not agreed.",
    inRoleReaction: "They felt blamed for a system problem.",
    endTurnReasons: "The conversation turned to fault rather than process.",
    endTurnTimecodeSeconds: 418,
    conversationSteps: [
      step("common_ground", "hit", "Opened on the shared goal."),
      step("frame_concern", "missed", "The concern arrived as an accusation."),
    ],
    disengagementDecline: {
      value: 0.82,
      episodes: [
        {
          kind: "disengagement_cross",
          start_s: 380,
          end_s: 418,
          causes: ["position_unacknowledged", "non_answer"],
        },
      ],
    },
  },
});

/**
 * A clinical-communication persona session. The analysis carries a tagged
 * utterance and a hidden-fact quote; the export prints the disclaimer, the
 * counts, the checklist and whether each fact came out — never the speech.
 */
const personaReport = fixture({
  typeSlug: "clinical-communication",
  input: {
    kind: "difficult-conversation",
    conversationId: "cc-fixture",
    conversationTitle: "New diagnosis visit",
    source: "seeded",
    role: "Patient",
    studentRole: "Clinician",
    situation: "A new diagnosis is being explained.",
    sharedBackstory: "First visit since the results came back.",
    studentObjective: "Check understanding before closing.",
    stakes: "The patient leaves with a treatment decision.",
    difficulty: "receptive",
    avatarId: "avatar-fixture",
    personaStyle: "clinical-communication",
    personaName: "R. Alvarez",
  },
  outcome: {
    personaAnalysis: {
      version: 1,
      style: "clinical-communication",
      frameworkKey: "clinical-communication",
      model: "fixture",
      utterances: [
        { index: 0, text: CANARY.utterance, codes: ["open_question"] },
      ],
      counts: { open_question: 6, closed_question: 2, teach_back: 1 },
      metrics: [],
      steps: [step("agenda", "hit", "Set the agenda before the news.")],
      facts: [
        {
          id: "fact-1",
          label: "Lives alone since March",
          elicited: true,
          evidenceQuote: CANARY.personaHiddenFact,
        },
      ],
      cues: [
        {
          id: "cue-1",
          label: "Worry about work",
          status: "acknowledged",
          evidenceQuote: CANARY.personaHiddenFact,
        },
      ],
    },
  },
});

const networkingReport = fixture({
  typeSlug: "networking",
  input: {
    kind: "networking",
    personaSource: "character",
    characterId: "char-fixture",
    personaId: null,
    displayName: "Jordan Baptiste",
    goal: "Ask for an introduction to their data platform lead.",
    interviewerAvatarId: null,
    interviewerVoice: null,
    budgetSeconds: 900,
  },
  outcome: {
    askMade: true,
    askOutcome: "deflected",
    commonGround: "Both worked on claims data migrations.",
  },
});

const elevatorReport = fixture({
  typeSlug: "pitch-elevator",
  terminationReason: "pitch_too_long",
  terminationAtSeconds: 96,
  input: {
    kind: "pitch",
    pitchKind: "elevator",
    pitchSubject: "A triage scheduling tool",
    listenerKnowledge: "name-role",
    deckId: null,
    slideCount: null,
    askPriceUsd: null,
    askEquityPct: null,
    fairValueBand: null,
    firstTurnWindowSeconds: 20,
    budgetSeconds: 120,
    listenerPersona: null,
  },
  outcome: {
    earlyEndReasons: "The pitch had not reached an ask by the ninety-second mark.",
  },
});

/** The investor deck: slide timeline plus the ask/settled/fair triple. */
const deckReport = fixture({
  typeSlug: "pitch-deck",
  slideHighWaterMark: 6,
  slideReveals: [
    { index: 0, atTurnIndex: 0, atElapsedSeconds: 12 },
    { index: 3, atTurnIndex: 5, atElapsedSeconds: 240 },
    { index: 6, atTurnIndex: 11, atElapsedSeconds: 735 },
  ],
  timeBudgetSeconds: 1200,
  elapsedSeconds: 1500,
  input: {
    kind: "pitch",
    pitchKind: "deck",
    pitchSubject: "Triage scheduling",
    listenerKnowledge: "full-profile",
    deckId: "deck-fixture",
    slideCount: 9,
    askPriceUsd: 1_500_000,
    askEquityPct: 12,
    fairValueBand: {
      priceUsdMin: 900_000,
      priceUsdMax: 1_200_000,
      equityPctMin: 15,
      equityPctMax: 20,
    },
    firstTurnWindowSeconds: 30,
    budgetSeconds: 1200,
    listenerPersona: null,
  },
  outcome: {
    dealReached: true,
    settledPriceUsd: 1_000_000,
    settledEquityPct: 18,
    negotiationNotes: "The round closed at the low end of the band.",
  },
});

const fundingReport = fixture({
  typeSlug: "pitch-funding",
  input: {
    kind: "pitch",
    pitchKind: "deck",
    pitchSubject: "Clinic outreach program",
    listenerKnowledge: "name-role",
    deckId: "deck-fixture",
    slideCount: 5,
    askPriceUsd: null,
    askEquityPct: null,
    fairValueBand: null,
    firstTurnWindowSeconds: 30,
    budgetSeconds: 1200,
    listenerPersona: null,
    deckModeInputs: {
      mode: "pitch-funding",
      requestedAmountUsd: 250_000,
      useOfFunds: "Two outreach coordinators and a mobile unit lease.",
    },
  },
  outcome: {
    fundedAmountUsd: 150_000,
    fundingPosition: "partial",
    fundingRationale: "The coordinator roles were funded; the lease was not.",
  },
});

/**
 * Technical coding, with the private assignment payload planted on the
 * snapshot: a reference solution, a hint ladder, hidden tests, and raw public
 * test fixture values.
 */
const codingReport = fixture({
  typeSlug: "technical-coding",
  input: {
    kind: "technical-coding",
    assignmentId: "assign-fixture",
    assignmentVersion: "1",
    assignmentHash: "hash-fixture",
    language: "python",
    runtimePolicyVersion: "1",
    selectedAt: "2026-12-01T12:00:00.000Z",
    assignment: {
      id: "assign-fixture",
      version: "1",
      contentHash: "hash-fixture",
      title: "Merge overlapping intervals",
      statement:
        "Given a list of intervals, merge every pair that overlaps and return the result sorted by start.",
      constraints: ["At most 10,000 intervals", "Coordinates fit in 32 bits"],
      examples: [],
      starterCode: "def merge(intervals):\n    pass\n",
      starterCodeByLanguage: {
        python: "def merge(intervals):\n    pass\n",
        javascript: "function merge(intervals) {}\n",
      },
      publicTests: [
        { id: "t1", label: "Two overlapping intervals merge", input: CANARY.testFixture, expected: CANARY.testFixture },
        { id: "t2", label: "Disjoint intervals are preserved", input: CANARY.testFixture, expected: CANARY.testFixture },
      ],
      expectedComplexity: "O(n log n)",
      topics: ["arrays"],
      difficulty: "medium",
      // Planted: `toPublicTechnicalAssignment` strips all four. A section that
      // reflected the assignment object would print them anyway.
      referenceSolution: CANARY.referenceSolution,
      hintLadder: [CANARY.hint, CANARY.hint, CANARY.hint],
      hiddenTests: [{ id: "h1", input: CANARY.hiddenTest, expected: CANARY.hiddenTest }],
    },
  },
  outcome: {
    codingSteps: [step("restate", "hit", "Restated the problem in one line.")],
  },
});

/** Every fixture's text must be free of every canary, whatever its family. */
const ALL_FIXTURES: Array<[string, ReportDTO]> = [
  ["scenario", scenarioReport],
  ["problem interview", problemReport],
  ["difficult conversation", conversationReport],
  ["persona", personaReport],
  ["networking", networkingReport],
  ["elevator pitch", elevatorReport],
  ["investor deck", deckReport],
  ["funding request", fundingReport],
  ["technical coding", codingReport],
];

/* -------------------------------------------------------------------------- */
/* Extraction                                                                  */
/* -------------------------------------------------------------------------- */

async function extract(report: ReportDTO): Promise<{ pages: string[]; all: string }> {
  const bytes = await buildInterviewReportPdf(report);
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    isEvalSupported: false,
  }).promise;
  const pages: string[] = [];

  for (let i = 1; i <= doc.numPages; i += 1) {
    const content = await (await doc.getPage(i)).getTextContent();

    pages.push(
      content.items
        .map((item) =>
          item && typeof item === "object" && "str" in item
            ? ((item as { str?: string }).str ?? "")
            : "",
        )
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  await doc.destroy();

  return { pages, all: pages.join("\n") };
}

/** Text with react-pdf's soft hyphenation undone, for phrase assertions. */
function dehyphenate(text: string): string {
  return text.replace(/-\s+/g, "");
}

/* -------------------------------------------------------------------------- */

async function main() {
  console.log("1. Export policy is one rule, and it is honest");
  check(
    "refuses a report that is not READY",
    !canExportReportPdf({ ...networkingReport, status: "PENDING" } as ReportDTO),
  );
  check(
    "refuses a report whose stored snapshot did not narrow",
    !canExportReportPdf({ ...networkingReport, input: null } as ReportDTO),
  );
  check("refuses an unknown input kind", !isExportableInputKind("mystery-mode"));
  check("admits every fixture family", ALL_FIXTURES.every(([, r]) => canExportReportPdf(r)));
  check(
    "keeps the interview filename stem",
    reportExportFilename(problemReport) ===
      "leadership-avatar-interview-report-2026-12-01.pdf",
  );
  check(
    "names a non-interview download as a practice report",
    reportExportFilename(deckReport) ===
      "leadership-avatar-practice-report-2026-12-01.pdf",
  );
  // The capability must not claim a mode whose report page does not exist, and
  // every exportable mode must still have its browser chrome.
  check(
    "every engine type still resolves report chrome",
    ENGINE_TYPES.every((type) => getReportChrome(type.slug) !== null),
  );

  console.log("\n2. Scenario / case study");
  const scenario = await extract(scenarioReport);
  check("names the scenario", scenario.all.includes("Clinic throughput review"));
  check("lists the cast", scenario.all.includes("Dana Whitfield"));
  check(
    "reports only THAT criteria applied",
    scenario.all.includes("Criteria applied"),
  );
  check("omits the scenario brief", !scenario.all.includes(CANARY.scenarioBackground));
  check("omits the author criteria text", !scenario.all.includes(CANARY.scenarioCriteria));
  check("omits a character's brief", !scenario.all.includes(CANARY.characterBrief));
  check(
    "does not call a scenario report an interview",
    !scenario.all.includes("Post-interview performance report") &&
      scenario.all.includes("Post-session performance report"),
  );

  console.log("\n3. Problem interview");
  const problem = await extract(problemReport);
  check("renders the problem prompt", dehyphenate(problem.all).includes("lost four points of margin"));
  check("renders the graded process steps", problem.all.includes("Clarify the question"));
  check("omits every exhibit", !problem.all.includes(CANARY.unrevealedExhibit));
  check("omits the resume text", !problem.all.includes(CANARY.resume));
  check("omits the job description text", !problem.all.includes(CANARY.jobDescription));
  check(
    "does not reflect an unvetted outcome field",
    !problem.all.includes(CANARY.unknownOutcomeField),
  );
  check(
    "keeps the interview wording for an interview report",
    problem.all.includes("Post-interview performance report"),
  );

  console.log("\n4. Difficult conversation");
  const conversation = await extract(conversationReport);
  check("names how it ended", conversation.all.includes("They walked out"));
  check(
    "says the report is still scored on what happened",
    conversation.all.includes("still scored on what did happen"),
  );
  check("renders the outcome record", conversation.all.includes("Objective: partially met"));
  check("renders the five moves", conversation.all.includes("Frame the concern"));
  check(
    "renders the observable disengagement signals",
    conversation.all.includes("Observable signals"),
  );
  check(
    "describes a cause observably",
    conversation.all.includes("position was never acknowledged"),
  );
  check("omits the character's hidden position", !conversation.all.includes(CANARY.hiddenPosition));
  // The end banner is an outcome, not an error — and it must precede the
  // scores, where it cannot be skipped.
  check(
    "puts the end outcome before the score cards",
    conversation.all.indexOf("How it ended") <
      conversation.all.indexOf("Performance at a glance"),
  );

  console.log("\n5. Questioned persona");
  const persona = await extract(personaReport);
  check(
    "renders the practice-only disclaimer",
    persona.all.includes("Communication practice only"),
  );
  check(
    "puts the disclaimer before the score cards",
    persona.all.indexOf("Practice only") <
      persona.all.indexOf("Performance at a glance"),
  );
  check("renders the behavior counts", persona.all.includes("Open questions"));
  check("reports whether a hidden fact came out", persona.all.includes("Drawn out"));
  check("omits the tagged utterance", !persona.all.includes(CANARY.utterance));
  check(
    "omits the hidden-fact evidence quote",
    !persona.all.includes(CANARY.personaHiddenFact),
  );

  console.log("\n6. Networking");
  const networking = await extract(networkingReport);
  check("renders the goal", networking.all.includes("introduction to their data platform lead"));
  check("renders how the ask landed", networking.all.includes("neither agreed nor refused"));
  check(
    "says the outcome is not part of the score",
    dehyphenate(networking.all).includes("isn't part of your score"),
  );

  console.log("\n7. Elevator pitch");
  const elevator = await extract(elevatorReport);
  check("names the early end", elevator.all.includes("lost patience"));
  check(
    "states the limited-evidence consequence",
    elevator.all.includes("limited evidence"),
  );
  check("discloses the listener", elevator.all.includes("Your listener"));

  console.log("\n8. Deck family");
  const deck = await extract(deckReport);
  check("renders slide coverage", deck.all.includes("7 of 9 slides"));
  check("names the slides never reached", deck.all.includes("never shown"));
  check("renders the reveal timeline", deck.all.includes("Reveal timeline"));
  check("notes the overrun", deck.all.includes("over"));
  check("renders the ask", deck.all.includes("$1.5M"));
  check("renders the settled terms", deck.all.includes("$1M"));
  check("reveals the fair range after the session", deck.all.includes("Hidden from you during the meeting"));
  // $1M settled against a $900k–$1.2M band: the renderer must place it, and
  // place it correctly — a wrong relation is worse than none.
  check("places the settled price inside the band", deck.all.includes("inside the range"));
  check("does not misplace it", !deck.all.includes("below the range") && !deck.all.includes("above the range"));
  const funding = await extract(fundingReport);
  check("renders the funding verdict", funding.all.includes("Partially funded"));
  check("renders the requested amount", funding.all.includes("$250k"));
  check(
    "does not render the negotiation triple for a non-negotiating mode",
    !funding.all.includes("Hidden from you during the meeting"),
  );

  console.log("\n9. Technical coding");
  const coding = await extract(codingReport);
  check("renders the assignment statement", dehyphenate(coding.all).includes("merge every pair that overlaps"));
  check("renders the visible test labels", coding.all.includes("Two overlapping intervals merge"));
  check("renders the process checklist", coding.all.includes("Process steps"));
  check("omits the reference solution", !coding.all.includes(CANARY.referenceSolution));
  check("omits the hint ladder", !coding.all.includes(CANARY.hint));
  check("omits the hidden tests", !coding.all.includes(CANARY.hiddenTest));
  check("omits raw test fixture values", !coding.all.includes(CANARY.testFixture));
  check(
    "says test data is not reproduced",
    coding.all.includes("not reproduced in this export"),
  );

  console.log("\n10. Every family, every canary");
  const canaries = Object.entries(CANARY);
  const extracted = await Promise.all(
    ALL_FIXTURES.map(async ([label, report]) => [label, await extract(report)] as const),
  );

  for (const [label, text] of extracted) {
    const leaked = canaries.filter(([, value]) => text.all.includes(value));

    check(
      `${label}: carries no planted private value${leaked.length ? ` (leaked: ${leaked.map(([k]) => k).join(", ")})` : ""}`,
      leaked.length === 0,
    );
    // A JSON fragment in extracted text means a section stringified stored
    // data rather than reading a validated view.
    check(
      `${label}: prints no JSON fragments`,
      !/\{\s*"|"\s*:\s*(?:"|\d|\[|\{)/.test(text.all),
    );
    check(`${label}: omits the Moments surface`, !/\bMoments\b/.test(text.all));
    check(
      `${label}: numbers every page against the real total`,
      text.pages.every((page, index) => page.includes(`${index + 1} / ${text.pages.length}`)),
    );
    check(
      `${label}: extracts selectable text from every page`,
      text.pages.every((page) => page.trim().length > 0),
    );
  }

  console.log("\n11. A family with no data renders no empty headings");
  // `pitch-general` declares no outcome panel at all; a deck report with no
  // outcome and no slide data must not print a verdict or an empty timeline
  // heading beyond the coverage line.
  const bare = await extract(
    fixture({
      typeSlug: "pitch-general",
      input: {
        kind: "pitch",
        pitchKind: "deck",
        pitchSubject: null,
        listenerKnowledge: null,
        deckId: null,
        slideCount: null,
        askPriceUsd: null,
        askEquityPct: null,
        fairValueBand: null,
        firstTurnWindowSeconds: null,
        budgetSeconds: null,
        listenerPersona: null,
      },
    }),
  );
  check("renders no verdict without an outcome", !bare.all.includes("verdict"));
  check("renders no negotiation triple for a general deck", !bare.all.includes("fair range"));
  check("renders no disengagement section without episodes", !bare.all.includes("Observable signals"));
  check("still renders the shared sections", bare.all.includes("Performance at a glance"));

  console.log(failures === 0 ? "\nAll checks passed.\n" : `\n${failures} check(s) FAILED.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
