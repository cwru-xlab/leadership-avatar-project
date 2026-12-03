/**
 * "How this is measured" copy for every delivery metric a report shows
 * (issue #125). ONE module so the Delivery tab, the Statistics tab and the
 * study-plan Delivery card can never explain the same figure two ways.
 *
 * Keyed by the row LABEL the surfaces already render: `MetricBandRow.label`
 * from `bands.ts`, plus the Statistics tab's own figure labels ("Speech rate",
 * "Volume consistency", "Speaking time"). A label with no entry renders no
 * explainer — descriptive observation rows carry their own caveat instead.
 *
 * EVERY NUMBER HERE MIRRORS A CONSTANT. If you change one of these, change the
 * sentence too:
 *   - Eye contact / Attention cone: FORWARD_YAW_LIMIT_DEG (25),
 *     FORWARD_PITCH_LIMIT_DEG (20) in `visual-capture.ts`; bands in
 *     `bandEyeContact` / `bandAttentiveness`; 10 s = MIN_LISTENING_SAMPLES_FOR_BAND
 *     (60 samples at METRICS_SAMPLE_HZ 6).
 *   - Framing: CENTER_X_MIN/MAX (0.25-0.75), CENTER_Y_MIN/MAX (0.15-0.75);
 *     `bandFraming`.
 *   - On camera: `bandOnCamera`.
 *   - Lighting: LUMA_SAMPLE_EVERY_N_TICKS (12 at 6 Hz = every 2 s),
 *     LUMA_MIN_OK / LUMA_MAX_OK.
 *   - Steadiness: OUT_OF_FRAME_RATIO_THRESHOLD (0.15), HIGH_MOVEMENT_THRESHOLD.
 *   - Others in frame: MULTIPLE_FACES_RATIO_THRESHOLD (0.1).
 *   - Pace: `bandPace`; interview target 100-159 in `ReportStatistics.tsx`.
 *   - Filler words: FILLER_WORD_LEXICON in `types.ts`; `bandFillerDensity`.
 *   - Pauses: PAUSE_GAP_SECONDS (1.5) in `vocal-capture.ts`; `bandPauseRate`.
 *   - Volume: RMS_POLL_MS (100), `computeVolumeConsistency`; `bandVolume`.
 *   - Gesturing: GESTURE_RATE_STILL_MAX (2), GESTURE_RATE_EXCESSIVE_MIN (20).
 *   - Hands near face: HANDS_NEAR_FACE_TRIP_PCT (50).
 *   - Posture drift: POSTURE_BASELINE_WINDOW_S (20), POSTURE_DRIFT_SUSTAINED_S (8).
 */

const EYE_CONTACT =
  "We track which way your head is pointing, not your pupils: a moment counts when your face is turned within about 25° left or right and 20° up or down of the camera. 70% or more of the session is Strong. Glasses glare, dim light, a camera set off to one side or reading notes can lower it.";

const PACE =
  "Words per minute, from word timings in a transcript of your recorded answers. 125–159 wpm reads as well paced, and the interview target is 100–159.";

const VOLUME =
  "We sample your microphone level ten times a second while you speak and measure how much it swings around your average. 85% or more is Very steady. Mic distance, automatic volume adjustment, background noise and deliberate emphasis all affect it.";

export const METRIC_EXPLANATIONS: Readonly<Record<string, string>> = {
  // On camera
  "Eye contact": EYE_CONTACT,
  Attention:
    "The same head-direction check as eye contact, counted only while the interviewer was talking. 85% or more is Consistently attentive; it only appears when there were at least 10 seconds of listening.",
  Framing:
    "The share of the session your face sat in the middle of the frame: the middle half side to side, the upper middle top to bottom. 80% or more is Well centered, and time off camera counts against it.",
  "On camera":
    "The share of the session the camera could find your face at all. 90% or more is Mostly present; strong backlight, a hand over your face or leaning out of view can drop it.",
  Lighting:
    "The average brightness of your face, checked every 2 seconds. Clear means it was neither too dark nor washed out; a bright window behind you is the most common cause of Dim or uneven.",
  Steadiness:
    "Flags when your face touches the edge of the frame more than 15% of the time (drifts out of frame), or when your head moves a lot from moment to moment (restless). Small natural movement is fine.",
  "Others in frame":
    "Notes when a second face was visible for more than 10% of the session. Someone passing briefly doesn't count, and this is never treated as a fault in your delivery.",

  // Voice
  Pace: PACE,
  "Speech rate": PACE,
  "Filler words":
    "Counts words like “um”, “uh”, “like”, “you know”, “basically”, “so” and “right” per 100 words you speak. Under 1 per 100 is Minimal. It matches words, so an ordinary “so” or “like” also counts, and the transcriber sometimes drops a soft “um”.",
  Pauses:
    "Counts silences of 1.5 seconds or more between words inside an answer; the gap before you start answering is not counted. Up to 3 per spoken minute is Natural.",
  Volume: VOLUME,
  "Volume consistency": VOLUME,
  "Speaking time":
    "The total length of your spoken answers we could analyze. Typed answers are never counted against you.",

  // Body language
  Gesturing:
    "Counts clear hand movements per minute, ignoring small twitches and adjusting for how close you sit to the camera. 2 or fewer is Very still and 20 or more is A lot of movement; hands out of frame can't be counted.",
  "Hands near face":
    "How often a visible hand was close to your face. Frequent means it was near your face in at least half of the moments your hands were in view.",
  "Posture drift":
    "Your first 20 seconds set your starting posture. This flags if your shoulders, head or torso stayed noticeably shifted from it for 8 seconds or more — it compares you with yourself, not with an ideal posture.",
  "Measured from":
    "Which body points were visible enough to use. Posture comments rely only on these, so sitting farther back to show your shoulders gives a fuller read.",
};

/** The explanation for a metric row's label, or null when it has none. */
export function metricExplanation(label: string): string | null {
  return METRIC_EXPLANATIONS[label] ?? null;
}
