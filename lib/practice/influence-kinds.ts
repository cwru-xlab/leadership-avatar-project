/**
 * Client-safe constants for the live "what this changes" preview for customization text inputs (#119).
 *
 * Students could not tell how much a pasted job posting, pitch subject or
 * audience description actually shapes the conversation. After they type, we
 * show the avatar's likely focus, extracted from their own text, under a fixed
 * headline that says truthfully how the field is used.
 *
 * HONESTY. Each headline below describes what the live prompt really does
 * with the field (see the cited prompt builders). The chips are a PREVIEW of
 * likely focus areas, not a promise: the avatar improvises within them.
 *
 * PRIVACY. The text is sent once to the model to produce the chips and is
 * not stored or logged (the route logs lengths only). The two inputs that
 * already run their own AI step, the real-interviewer description ("Build
 * persona") and the networking person ("Use this person", which needs a
 * consent box first), do NOT use this preview: their distilled persona is
 * already the preview, and nothing may be sent before that consent.
 *
 * HIDDEN FIELDS. The networking goal and the talk takeaway are deliberately
 * NEVER shown to the avatar (lib/networking/prompts.ts, lib/pitch/talk-prompts.ts);
 * only the evaluator sees them. They get a fixed `HIDDEN_FIELD_NOTES` line
 * instead of a preview, because "the avatar will focus on..." would be false.
 */

export const HIDDEN_FIELD_NOTES = {
  "networking-goal":
    "They won't see this. It stays private to you, and your report checks whether you earned it.",
  "talk-takeaway":
    "Your audience won't see this. Your report compares it with what they actually took away.",
} as const;

export const INFLUENCE_KINDS = [
  "job-posting",
  "pitch-subject",
  "funding-use",
  "buyer-profile",
  "talk-audience",
] as const;

export type InfluenceKind = (typeof INFLUENCE_KINDS)[number];

export function isInfluenceKind(value: unknown): value is InfluenceKind {
  return typeof value === "string" && (INFLUENCE_KINDS as readonly string[]).includes(value);
}

interface KindSpec {
  /** Shown above the chips. Must match how the live prompt uses the field. */
  headline: string;
  /** Tells the extractor what the avatar does with this text. */
  role: string;
}

export const INFLUENCE_SPECS: Record<InfluenceKind, KindSpec> = {
  // lib/interview/prompts.ts: the posting grounds role-specific questions.
  "job-posting": {
    headline: "Your interviewer will draw role questions from",
    role: "An interviewer will use this job posting to ask role-specific interview questions. List the skills, responsibilities and experiences they are most likely to ask about.",
  },
  // lib/pitch/elevator-prompts.ts: the listener reacts to what is pitched.
  "pitch-subject": {
    headline: "Your listener will probe",
    role: "A listener hearing an elevator pitch about this will ask follow-up questions. List what they are most likely to probe (value, audience, proof, differentiation...).",
  },
  // lib/pitch/funding-type.ts: the investor presses on the ask.
  "funding-use": {
    headline: "Your investor will press on",
    role: "An investor hearing a funding ask with this use of funds will challenge it. List what they are most likely to press on.",
  },
  // lib/pitch/product-type.ts: the avatar plays this buyer.
  "buyer-profile": {
    headline: "Your buyer will care about",
    role: "The AI will role-play this buyer during a product pitch. List the concerns and priorities this buyer will bring up.",
  },
  // lib/pitch/talk-type.ts: the avatar plays a member of this audience.
  "talk-audience": {
    headline: "Your audience will want to hear about",
    role: "The AI will play a member of this audience during a talk. List what they will expect and ask about.",
  },
};

/** Ignore tiny inputs: nothing useful to extract, and it saves a model call. */
export const MIN_PREVIEW_CHARS = 25;
/** Cap what is sent; a posting longer than this adds little to a 5-chip preview. */
export const MAX_PREVIEW_INPUT_CHARS = 6_000;
