import type {
  CameraMode,
  VisualUnscoredReason,
  VocalUnscoredReason,
} from "@/lib/metrics/types";

export type DeliveryCardState =
  | "scored"
  | "not_yet_measured"
  | "camera_off"
  | "typed_only"
  | "speech_too_short"
  | "insufficient_data"
  | "not_scored";

export const SCORE_LABELS: Record<number, string> = {
  5: "Excellent",
  4: "Strong",
  3: "Solid",
  2: "Developing",
  1: "Needs work",
};

export function scoreLevel(score: number): 1 | 2 | 3 | 4 | 5 {
  return Math.min(5, Math.max(1, Math.round(score))) as 1 | 2 | 3 | 4 | 5;
}

/**
 * Determines whether a delivery dimension has a score and, when it does not,
 * the exact user-facing reason. This is deliberately server-safe so the PDF
 * export and the browser report cannot disagree about score suppression.
 */
export function resolveCardState(
  cameraMode: CameraMode | null,
  unscoredReason: VisualUnscoredReason | VocalUnscoredReason | null,
  score: number | null,
): DeliveryCardState {
  if (cameraMode == null) return "not_yet_measured";
  if (unscoredReason === "CAMERA_OFF_OPTOUT") return "camera_off";
  if (unscoredReason === "TYPED_ONLY") return "typed_only";
  if (unscoredReason === "SPEECH_TOO_SHORT") return "speech_too_short";
  if (unscoredReason === "INSUFFICIENT_DATA") return "insufficient_data";
  if (score === null) return "not_scored";
  return "scored";
}

export const UNSCORED_COPY: Record<
  Exclude<DeliveryCardState, "scored">,
  { headline: string; subLine: string }
> = {
  not_yet_measured: {
    headline: "Not yet measured",
    subLine: "Requires video and audio analysis",
  },
  camera_off: {
    headline: "Not measured",
    subLine: "You practiced with your camera off, so this category wasn't scored.",
  },
  typed_only: {
    headline: "Not measured",
    subLine: "You typed your answers, so there was no speech to measure.",
  },
  speech_too_short: {
    headline: "Not enough speech to score",
    subLine:
      "You spoke, but not enough in this session to score reliably — see the measurements below for what we could capture.",
  },
  insufficient_data: {
    headline: "Insufficient data",
    subLine:
      "We couldn't measure this reliably — your camera or microphone stopped part-way through.",
  },
  not_scored: {
    headline: "Not scored",
    subLine: "The transcript didn't support a score.",
  },
};
