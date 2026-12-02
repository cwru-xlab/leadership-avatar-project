/**
 * Per-type report chrome descriptors for `/practice/[type]/report/[reportId]`.
 *
 * THESE ARE PRESERVED PRE-PHASE-13 DIVERGENCES, NOT A DESIGN.
 *
 * Interview and scenario report pages already differed in poll cadence,
 * give-up window, stalled affordance, 401 handling, and 404 re-poll
 * guards before Phase 13. REQ-69 forbids converging them in this phase —
 * each type keeps the exact behavior its legacy page had.
 *
 * Anyone tempted to "tidy" these numbers into one shared constant should
 * read that requirement first and leave this file alone.
 *
 * Extras exist so a new type contributes report panels without the one
 * report page learning its name. If you are about to write `typeSlug ===`
 * in the report page, add an extras entry here instead.
 */

import type { ReactNode } from "react";
import type { ReportDTO } from "@/lib/report/dto";
import type { CheckInLead } from "@/lib/report/check-in";

import { deckModeNegotiates, isDeckModeSlug, type DeckModeSlug } from "@/lib/pitch/deck-modes";

import NetworkingOutcomePanel from "@/components/practice/panels/NetworkingOutcomePanel";
import ConversationEndBanner from "@/components/practice/report/ConversationEndBanner";
import ConversationStepsPanel from "@/components/practice/report/ConversationStepsPanel";
import ConversationOutcomePanel from "@/components/practice/report/ConversationOutcomePanel";
import DeckTimelinePanel from "@/components/practice/report/DeckTimelinePanel";
import DeckVerdictPanel from "@/components/practice/report/DeckVerdictPanel";
import { DisengagementDeclinePanel } from "@/components/practice/report/DisengagementDeclinePanel";
import InRoleReactionPanel from "@/components/practice/report/InRoleReactionPanel";
import NegotiationTriplePanel from "@/components/practice/report/NegotiationTriplePanel";
import ListenerIdentityPanel from "@/components/practice/report/ListenerIdentityPanel";
import PitchOutcomeBanner from "@/components/practice/report/PitchOutcomeBanner";
import ProblemQuestionPanel from "@/components/practice/report/ProblemQuestionPanel";
import ProcessStepsPanel from "@/components/practice/report/ProcessStepsPanel";
import {
  CodingScoresPanel,
  CodingSolutionPanel,
  CodingStepsPanel,
  isCodingReport,
} from "@/components/practice/report/CodingReportPanels";
import { getInterviewType } from "@/lib/interview/types";
import { routes } from "@/lib/routes";
import { asPersonaAnalysis } from "@/lib/questioned-persona/report";
import { asProblemSessionSnapshot } from "@/lib/problem-interview/session-state";
import {
  PersonaChecklistPanel,
  PersonaCountsPanel,
  PersonaDisclaimerBanner,
} from "@/components/practice/report/PersonaReportPanels";

export type StalledAffordance = "retry" | "check-again";

/** Slot position relative to the shared score cards. */
export type ReportExtrasSlot = "above" | "below";

export type ReportExtrasRenderer = (report: ReportDTO) => ReactNode;

/**
 * One mode-specific tab, contributed INTO the report's existing strip.
 *
 * Mode analysis used to have only `above` and `below`, and the two heaviest
 * cases ended up at opposite ends of the page: a problem interview pushed the
 * four score cards below "The Problem" and "Process steps", while MITI's
 * counts and checklist sat past the Moments timeline. Same class of content,
 * opposite ends, and the report frame asks for the scores up front.
 *
 * A tab is for ANALYSIS a student reads once they know the score. It is never
 * for a banner, a disclaimer or required consent — those stay in flow, where
 * they cannot be left unopened (rule: never hide errors or consent).
 *
 * `key` must be stable: it identifies the tab to HeroUI and would otherwise
 * reset the selection on re-render.
 */
export interface ReportExtraTab {
  key: string;
  title: string;
  /**
   * Whether this report has the data the tab shows.
   *
   * REQUIRED, because a tab cannot self-null the way a panel can. Every
   * mode panel returns null when its snapshot is absent, so `extras` slots
   * were safe to declare unconditionally — `INTERVIEW_CHROME` is shared by
   * all interview presets, and a general or technical report simply rendered
   * nothing. A tab is different: the strip would still show its title and
   * open an empty panel. The predicate must match the panels' own guard.
   */
  available: (report: ReportDTO) => boolean;
  render: (report: ReportDTO) => ReactNode;
}

export interface ReportChrome {
  pollIntervalMs: number;
  giveUpAfterMs: number;
  stalledAffordance: StalledAffordance;
  distinguishes401: boolean;
  guardsRepollAfter404: boolean;
  showsCustomizationStrip: boolean;
  /**
   * Whether this report type should currently offer a PDF download. This is a
   * temporary product capability while the all-mode export renderer is rebuilt.
   */
  supportsPdfDownload?: boolean;
  /**
   * How the report check-in's coaching lines open, naming the real situation
   * this practice stands in for (see `CheckInLead` in `lib/report/check-in.ts`).
   */
  checkInLead: CheckInLead;
  /**
   * Per-type report panels. Types that declare none leave both slots
   * undefined — interview presets and case-study stay visually unchanged.
   */
  extras?: Partial<Record<ReportExtrasSlot, ReportExtrasRenderer>>;
  /**
   * Mode-specific tabs appended to the report's shared strip, after Content.
   * Heavy analysis belongs here rather than in `extras`, so the page keeps
   * ONE tab strip and opens on the score cards.
   */
  extraTabs?: ReportExtraTab[];
  /**
   * Where "Practice again" goes, for a type whose chrome does not show the
   * interview customization strip (that strip's types get it already). Absent
   * means no button, as before.
   */
  practiceAgainHref?: (report: ReportDTO) => string;
  /**
   * False hides the "From your resume" / "From the conversation" chips on
   * strengths and growth areas. For a type graded on something other than
   * the resume and conversation (a coding report is graded on the code), a
   * resume chip would claim a source the grade does not use.
   */
  showsSourceAttribution?: boolean;
}

/** Interview presets — sourced from `app/interview/[type]/report/[reportId]/page.tsx`. */
const INTERVIEW_CHROME: ReportChrome = {
  pollIntervalMs: 2000,
  giveUpAfterMs: 120_000,
  stalledAffordance: "retry",
  distinguishes401: true,
  guardsRepollAfter404: false,
  showsCustomizationStrip: true,
  checkInLead: "In a real interview",
  // quick-007. Without this slot a walked-out interview reached the report
  // with NOTHING explaining why it ended early — the engine recorded the
  // timecoded causes and no surface rendered them. The panel was wired into
  // pitch and deck chrome only, because those were the only types that could
  // walk out; `general`, `technical` and `early-career` now can too.
  //
  // Safe for the problem-interview presets that SHARE this chrome: the panel
  // self-nulls without a `disengagementDecline` record
  // (`asDisengagementDeclineRecord` returns null), and those types keep
  // `avatarMayEnd: false` so they can never produce one — the same
  // self-nulling discipline the deck chrome relies on for its four
  // non-walk-out modes.
  extras: {
    above: (report) => <DisengagementDeclinePanel report={report} />,
  },
  // Problem interviews (consulting case, product management) only: both
  // panels self-null without a problem snapshot, so the four classic
  // presets — and consulting reports from before problem interviews — render
  // exactly as they always have.
  //
  // Moved out of `extras.above` into the shared tab strip. In flow they sat
  // between the header and the score cards, so the four scores — which the
  // report frame puts up front — opened below two large panels, one of them
  // the full case prompt. As a tab the question stays one click away while
  // reading Moments, and the page opens on the score.
  extraTabs: [
    {
      key: "problem",
      title: "The Problem",
      // The panels' own guard, in one place: `ProblemQuestionPanel` and
      // `ProcessStepsPanel` both return null without a problem snapshot, so
      // the tab must be absent in exactly those cases. Without this, every
      // general and technical report — which share this chrome — would show
      // an empty "The Problem" tab.
      available: (report) =>
        report.input?.kind === "interview" &&
        asProblemSessionSnapshot(report.input.problem) !== null,
      render: (report) => (
        <>
          <ProblemQuestionPanel report={report} />
          <ProcessStepsPanel report={report} />
        </>
      ),
    },
  ],
};

// The temporary PDF safety stop is an explicit capability of the general
// interview report, rather than a slug check scattered through shared pages.
const GENERAL_INTERVIEW_CHROME: ReportChrome = {
  ...INTERVIEW_CHROME,
  supportsPdfDownload: true,
};

/** Case-study — sourced from `app/case-play/[caseId]/report/[reportId]/page.tsx`. */
const CASE_STUDY_CHROME: ReportChrome = {
  pollIntervalMs: 3000,
  giveUpAfterMs: 180_000,
  stalledAffordance: "check-again",
  distinguishes401: false,
  guardsRepollAfter404: true,
  showsCustomizationStrip: false,
  checkInLead: "In a real meeting",
};

/**
 * Difficult conversation — same poll discipline as interview; panels arrive
 * through extras only (Against 13-12 / 14-14 shape). Banner above scores;
 * factual outcome + in-role reaction below.
 */
const DIFFICULT_CONVERSATION_CHROME: ReportChrome = {
  pollIntervalMs: 2000,
  giveUpAfterMs: 120_000,
  stalledAffordance: "retry",
  distinguishes401: true,
  guardsRepollAfter404: false,
  showsCustomizationStrip: false,
  checkInLead: "In a real courageous conversation",
  extras: {
    above: (report) => <ConversationEndBanner report={report} />,
    below: (report) => (
      <>
        <ConversationStepsPanel report={report} />
        <ConversationOutcomePanel report={report} />
        <InRoleReactionPanel report={report} />
      </>
    ),
  },
};

/**
 * Networking — same poll discipline as interview; outcome panel below scores
 * through extras only. Seven dimensions arrive from the type declaration.
 *
 * Per 14-15's surface guard: this map plus `app/practice/[type]/page.tsx`
 * are the only places a type slug is permitted to appear in a `.tsx` file
 * outside the type's own components.
 */
/**
 * Technical coding. The headline four cards stay as they are; the coding
 * rubric (quality, communication, correctness) and the process checklist sit
 * in their own "Coding" tab, the way MI shows its MITI globals in "Behaviors".
 * "Your solution" is the learn-from-it tab: problem, final code, tests, hints,
 * the approach, and the model solution behind an explicit reveal.
 *
 * Both tabs need the coding snapshot; the steps panel self-nulls without
 * `codingSteps`, so a report graded before the checklist shows only scores.
 */
const TECHNICAL_CODING_CHROME: ReportChrome = {
  pollIntervalMs: 2000,
  giveUpAfterMs: 120_000,
  stalledAffordance: "retry",
  distinguishes401: true,
  guardsRepollAfter404: false,
  showsCustomizationStrip: false,
  checkInLead: "In a real interview",
  showsSourceAttribution: false,
  practiceAgainHref: (report) => {
    const base = routes.interview("technical-coding");
    return report.input?.kind === "technical-coding" ? `${base}?language=${report.input.language}` : base;
  },
  extraTabs: [
    {
      key: "coding",
      title: "Coding",
      available: isCodingReport,
      render: (report) => (
        <>
          <CodingScoresPanel report={report} />
          <CodingStepsPanel report={report} />
        </>
      ),
    },
    {
      key: "solution",
      title: "Your solution",
      available: isCodingReport,
      render: (report) => <CodingSolutionPanel report={report} />,
    },
  ],
};

/**
 * Questioned-persona types (clinical communication, motivational
 * interviewing) — difficult-conversation poll discipline; the practice-only
 * disclaimer above the scores, the counts panel and the checklist below.
 */
function personaChrome(checkInLead: string): ReportChrome {
  return {
    pollIntervalMs: 2000,
    giveUpAfterMs: 120_000,
    stalledAffordance: "retry",
    distinguishes401: true,
    guardsRepollAfter404: false,
    showsCustomizationStrip: false,
    checkInLead,
    extras: {
      // STAYS IN FLOW. A practice-only disclaimer is not analysis: behind a
      // tab a student could read the whole report without ever seeing it.
      above: (report) => <PersonaDisclaimerBanner report={report} />,
    },
    // Counts and checklist were below the Moments timeline — the furthest
    // point on the page from the scores they explain. Both are long by
    // design ("reports prefer more content"), which is what made them a
    // scroll rather than a read.
    extraTabs: [
      {
        key: "behaviors",
        title: "Behaviors",
        available: (report) => asPersonaAnalysis(report.outcome) !== null,
        render: (report) => (
          <>
            <PersonaCountsPanel report={report} />
            <PersonaChecklistPanel report={report} />
          </>
        ),
      },
    ],
  };
}

const CLINICAL_COMMUNICATION_CHROME = personaChrome("In a real patient encounter");
const MOTIVATIONAL_INTERVIEWING_CHROME = personaChrome("In a real counseling session");
const SALES_DISCOVERY_CHROME = personaChrome("In a real sales meeting");

const NETWORKING_CHROME: ReportChrome = {
  pollIntervalMs: 2000,
  giveUpAfterMs: 120_000,
  stalledAffordance: "retry",
  distinguishes401: true,
  guardsRepollAfter404: false,
  showsCustomizationStrip: false,
  checkInLead: "In a real networking conversation",
  extras: {
    below: (report) => <NetworkingOutcomePanel report={report} />,
  },
};

/**
 * Pitch types — same poll discipline as interview. Early-end banner / ask-vs-
 * fair extras land in 14-14; chrome must exist now so a READY elevator report
 * does not render as "Report not found" (getReportChrome returned null).
 *
 * Coverage contract: every slug in ENGINE_TYPES must resolve here. Enforced by
 * `scripts/verify-report-chrome-coverage.ts` (includes difficult-conversation
 * and networking explicitly).
 *
 * This map plus `app/practice/[type]/page.tsx` are the only places a type
 * slug may appear in a `.tsx` file outside a type's own components. All
 * five deck modes (19-01's `DECK_MODES` table) arrive here through
 * `isDeckModeSlug` rather than one line per mode — a sixth deck mode needs
 * no edit to this file.
 */
const PITCH_ELEVATOR_CHROME: ReportChrome = {
  pollIntervalMs: 2000,
  giveUpAfterMs: 120_000,
  stalledAffordance: "retry",
  distinguishes401: true,
  guardsRepollAfter404: false,
  showsCustomizationStrip: false,
  checkInLead: "When you pitch for real",
  extras: {
    above: (report) => <><ListenerIdentityPanel report={report} /><PitchOutcomeBanner report={report} /><DisengagementDeclinePanel report={report} /></>,
  },
};

/**
 * Deck-mode chrome — one factory for all five deck modes (investor, funding,
 * product, talk, general), resolved through `DECK_MODES` rather than one
 * `if (slug === "pitch-...")` per mode. Same interview poll discipline the
 * pitch chromes already use. Memoized per slug so `getReportChrome` returns
 * referentially-stable chrome across renders, matching the named-constant
 * shape every other chrome above uses.
 *
 * `extras.above`: `PitchOutcomeBanner` + `DisengagementDeclinePanel` for all
 * five modes — both already return null when their data is absent, and
 * with walk-out off (19-03) the four new modes simply have none. Kept
 * uniform rather than removed, so the slot shape never depends on the mode.
 *
 * `extras.below`: `DeckTimelinePanel` for all five (slide coverage/overrun
 * is shared deck capability), `NegotiationTriplePanel` ONLY when the mode
 * negotiates (`pitch-deck` today), and `DeckVerdictPanel` always — it
 * self-nulls for `pitch-deck` (owned by `NegotiationTriplePanel`) and
 * `pitch-general` (no outcome panel at all).
 */
const DECK_CHROME_CACHE = new Map<DeckModeSlug, ReportChrome>();

function deckChromeFor(slug: DeckModeSlug): ReportChrome {
  const cached = DECK_CHROME_CACHE.get(slug);
  if (cached) return cached;

  const chrome: ReportChrome = {
    pollIntervalMs: 2000,
    giveUpAfterMs: 120_000,
    stalledAffordance: "retry",
    distinguishes401: true,
    guardsRepollAfter404: false,
    showsCustomizationStrip: false,
    checkInLead: "In a real presentation",
    extras: {
      above: (report) => <><PitchOutcomeBanner report={report} /><DisengagementDeclinePanel report={report} /></>,
      below: (report) => (
        <>
          <DeckTimelinePanel report={report} />
          {deckModeNegotiates(slug) ? <NegotiationTriplePanel report={report} /> : null}
          <DeckVerdictPanel report={report} />
        </>
      ),
    },
  };

  DECK_CHROME_CACHE.set(slug, chrome);
  return chrome;
}

const INTERVIEW_PRESET_SLUGS = new Set([
  "general",
  "technical",
  "consulting",
  "early-career",
  "product-management",
  "finance",
  "system-design",
]);

/**
 * Render a chrome extras slot for the one report page. Generic — never
 * branches on a type slug. Returns null when the type declared no panel
 * for that slot or the report is not yet ready to show extras.
 */
export function renderReportExtras(
  chrome: ReportChrome | null | undefined,
  slot: ReportExtrasSlot,
  report: ReportDTO | null | undefined,
): ReactNode {
  if (!chrome?.extras || !report || report.status !== "READY") return null;
  const render = chrome.extras[slot];

  if (!render) return null;

  return render(report);
}

/**
 * The mode's tabs, or an empty list. Mirrors `renderReportExtras`'s READY
 * gate: a pending report must not show a tab whose panel has no data yet.
 *
 * Returns descriptors rather than rendered nodes, because `ReportBody` owns
 * the strip and must build each `<Tab>` itself — HeroUI reads its children
 * for the tab list, so a pre-rendered fragment would not register.
 */
export function reportExtraTabs(
  chrome: ReportChrome | null | undefined,
  report: ReportDTO | null | undefined,
): ReportExtraTab[] {
  if (!chrome?.extraTabs || !report || report.status !== "READY") return [];
  return chrome.extraTabs.filter((tab) => tab.available(report));
}

/**
 * Resolve report chrome for a practice type slug. Returns null for an
 * unknown slug so the report page can render not-found rather than
 * inventing a default cadence.
 */
export function getReportChrome(
  typeSlug: string | undefined | null,
): ReportChrome | null {
  if (!typeSlug) return null;
  const slug = typeSlug.trim().toLowerCase();

  if (slug === "general") return GENERAL_INTERVIEW_CHROME;
  if (slug === "case-study") return CASE_STUDY_CHROME;
  if (slug === "difficult-conversation") return DIFFICULT_CONVERSATION_CHROME;
  if (slug === "networking") return NETWORKING_CHROME;
  if (slug === "clinical-communication") return CLINICAL_COMMUNICATION_CHROME;
  if (slug === "motivational-interviewing") return MOTIVATIONAL_INTERVIEWING_CHROME;
  if (slug === "sales-discovery") return SALES_DISCOVERY_CHROME;
  if (slug === "technical-coding") return TECHNICAL_CODING_CHROME;
  if (slug === "pitch-elevator") return PITCH_ELEVATOR_CHROME;
  if (isDeckModeSlug(slug)) return deckChromeFor(slug);
  if (INTERVIEW_PRESET_SLUGS.has(slug)) return INTERVIEW_CHROME;
  // Any other interview preset (e.g. a newly registered problem interview
  // such as product-management) shares the interview chrome.
  if (getInterviewType(slug)) return INTERVIEW_CHROME;

  return null;
}
