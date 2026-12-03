"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createVocalCapture } from "@/lib/metrics/vocal-capture";
import { Button } from "@heroui/button";
import { Spinner } from "@heroui/spinner";
import { ChevronLeft, Lightbulb, Sparkles, Volume2 } from "lucide-react";

import type { InteractiveAvatarRef } from "@/components/HeyGenAvatar/InteractiveAvatar";
import { StreamingAvatarSessionState } from "@/components/HeyGenAvatar/logic";
import { FaceDetectionBanner } from "@/components/session/FaceDetectionBanner";
import { SelfViewThumbnail } from "@/components/session/SelfViewThumbnail";
import { SessionAvatar, useAvatarKeepAlive } from "@/components/session/SessionAvatar";
import {
  formatElapsed,
  PushToTalkControl,
  SessionLiveBadge,
  ROOM_PANE_HIDDEN_CLASS,
  STAGE_PANE_HIDDEN_CLASS,
  SessionControlDock,
  SessionRoom,
  SidePaneToggle,
  SessionSidePane,
  SessionStageHeader,
  SessionStagePane,
  SessionStatus,
} from "@/components/session/SessionRoom";
import { usePushToTalkRecorder } from "@/components/session/usePushToTalkRecorder";
import { TurnStatusStrip, deriveTurnState } from "@/components/session/TurnStatus";
import { useSyncVisualSpeaking, useVisualCapture } from "@/components/session/useVisualCapture";
import {
  completeDrillAttempt,
  startDrillAttempt,
  type DrillApiError,
} from "@/components/study-plan/drill/api";
import type { DrillDelivery, VoiceDrillRunnerProps } from "@/components/study-plan/drill/contract";
import type { VocalMetrics } from "@/lib/metrics/types";
import {
  MIN_GRADABLE_TRANSCRIPT_WORDS,
  type CompleteDrillAttemptBody,
} from "@/lib/study-plan/drill/types";
import type { StartAvatarRequest } from "@/types";

/**
 * The live VOICE_DRILL rep, built on the shared session chrome in
 * `components/session/` (the same pieces CoachedSessionShell uses — nothing
 * copied, nothing from components/practice): avatar stage + keep-alive,
 * push-to-talk recorder with vocal capture, self-view with face
 * detection and visual capture, and the dark two-pane room.
 *
 * FLOW
 * - Each rep (`rep` prop) starts ONE attempt (ref-guarded per rep). The
 *   runner stays mounted across reps so a retry reuses the live avatar
 *   session; the shell remounts it only when that session has died.
 * - Rep 0: the coach speaks `drill.scenarioPrompt` and then the fixed
 *   `liveTip`, once, when the stage reaches CONNECTED (the queued-speech fix:
 *   nothing is spoken into a stage that is not connected). The two server
 *   texts are spoken separately and verbatim — no tip is composed here.
 * - A retry does NOT re-read the scenario (it stays on screen): the coach
 *   says one line naming the library technique to focus on.
 * - The student answers by tap-to-send; each recording becomes a
 *   caption. The countdown starts on the first recording and is SOFT: at 0:00
 *   it asks the student to wrap up, it never stops them.
 * - Finish stops the capture, POSTs transcript + metrics, and hands the graded
 *   attempt up. Until then nothing numeric is on screen (REQ-85, 23-CONTEXT:
 *   numeric grade only at the end).
 */

/** After this long without CONNECTED the student is OFFERED captions only. */
const SLOW_CONNECT_NOTICE_MS = 15_000;
/** Upper bound on waiting for the scenario line before the tip. */
const SPEECH_WAIT_MAX_MS = 45_000;
/** The drill room's face banner line: delivery feedback, no score wording. */
const DRILL_FACE_BANNER_DETAIL = "Move back into frame so your drill feedback can include visuals.";

/** The one retry line. `focus` is a technique NAME from the closed library. */
export function retryLine(focus: string | null): string {
  return focus ? `Same scenario. This time, focus on: ${focus}.` : "Same scenario. Give it another go.";
}

interface Segment {
  text: string;
  spokenMs: number;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export default function VoiceDrillRunner({
  stepId,
  drill,
  liveTip,
  durationSeconds,
  cameraMode,
  coach,
  rep,
  active,
  retryFocus,
  onGraded,
  onExit,
  onStageLost,
}: VoiceDrillRunnerProps) {
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [stageReady, setStageReady] = useState(false);
  const [videoUnavailable, setVideoUnavailable] = useState(false);
  const [slowConnect, setSlowConnect] = useState(false);
  const [coachSpeaking, setCoachSpeaking] = useState(false);
  // #126: hide the side pane mid-drill (session-only).
  const [sidePaneHidden, setSidePaneHidden] = useState(false);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [talkError, setTalkError] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [answerStartedAt, setAnswerStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const avatarRef = useRef<InteractiveAvatarRef>(null);
  const stageReadyRef = useRef(false);
  const attemptRequestedForRepRef = useRef<number | null>(null);
  /** The rep whose opening line has been spoken (scenario+tip, or the retry line). */
  const introSpokenForRepRef = useRef<number | null>(null);
  const repRef = useRef(rep);
  repRef.current = rep;
  const retryFocusRef = useRef(retryFocus);
  retryFocusRef.current = retryFocus;
  const answerStartedRef = useRef(false);
  const slowConnectTimerRef = useRef<number | null>(null);
  const answerStartedAtRef = useRef<number | null>(null);
  /** Collected once; a resubmit after a grading hiccup resends the same body. */
  const collectedRef = useRef<DrillDelivery | null>(null);
  const bodyRef = useRef<CompleteDrillAttemptBody | null>(null);
  const captionsEndRef = useRef<HTMLDivElement>(null);

  const {
    cameraStream,
    faceMissing,
    startVisualCapture,
    stopVisualCapture,
    releaseVisualCapture,
    syncSpeaking,
  } = useVisualCapture();

  // One attempt per rep. The ref survives a dev double-effect.
  function beginAttempt(forRep: number): void {
    if (attemptRequestedForRepRef.current === forRep) return;
    attemptRequestedForRepRef.current = forRep;
    setAttemptId(null);
    setStartError(null);
    startDrillAttempt(stepId, cameraMode)
      .then((attempt) => {
        if (repRef.current === forRep) setAttemptId(attempt.id);
      })
      .catch((e: DrillApiError) => setStartError(e.error ?? "This drill could not start."));
  }

  useEffect(() => {
    beginAttempt(rep);
    // Mount only; later reps are started by the rep effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slow-connect offer, from mount (consent already happened).
  useEffect(() => {
    slowConnectTimerRef.current = window.setTimeout(() => {
      slowConnectTimerRef.current = null;
      if (!stageReadyRef.current) setSlowConnect(true);
    }, SLOW_CONNECT_NOTICE_MS);
    return () => {
      if (slowConnectTimerRef.current !== null) window.clearTimeout(slowConnectTimerRef.current);
    };
  }, []);

  // Countdown tick, from the first recording on.
  useEffect(() => {
    if (answerStartedAt === null) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [answerStartedAt]);

  useEffect(() => {
    captionsEndRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [segments.length]);

  // Kept alive while the result shows too, so "Try again" reuses the session.
  useAvatarKeepAlive(avatarRef, stageReady && !finishing);

  const avatarConfig = useMemo<StartAvatarRequest>(
    () =>
      ({
        quality: "low",
        avatarName: coach.avatarId,
        knowledgeId: undefined,
        voice: { rate: 1.0, voiceId: coach.voiceId, emotion: undefined },
        language: "en",
      }) as StartAvatarRequest,
    [coach.avatarId, coach.voiceId],
  );

  /**
   * The rep's opening line — once per rep, and only into a connected stage.
   * Rep 0: scenario, then the tip, both verbatim. A retry: the one retry line.
   */
  async function speakIntroOnce(): Promise<void> {
    const avatar = avatarRef.current;
    const forRep = repRef.current;
    if (introSpokenForRepRef.current === forRep || !avatar || !stageReadyRef.current) return;
    introSpokenForRepRef.current = forRep;
    setCoachSpeaking(true);
    try {
      if (forRep > 0) {
        avatar.speak(retryLine(retryFocusRef.current));
        await avatar.waitForSpeechEnd(SPEECH_WAIT_MAX_MS);
        return;
      }
      avatar.speak(drill.scenarioPrompt);
      await avatar.waitForSpeechEnd(SPEECH_WAIT_MAX_MS);
      // The tip stays on screen either way; it is not spoken over the student.
      if (stageReadyRef.current && !answerStartedRef.current) {
        avatarRef.current?.speak(liveTip);
        await avatarRef.current?.waitForSpeechEnd(SPEECH_WAIT_MAX_MS);
      }
    } finally {
      setCoachSpeaking(false);
    }
  }

  function startCaptureIfAllowed(): void {
    if (cameraMode !== "ON") return;
    startVisualCapture(() => answerStartedAtRef.current ?? Date.now());
  }

  function handleStageReady(): void {
    if (stageReadyRef.current) return;
    stageReadyRef.current = true;
    setStageReady(true);
    setSlowConnect(false);
    setVideoUnavailable(false);
    if (slowConnectTimerRef.current !== null) {
      window.clearTimeout(slowConnectTimerRef.current);
      slowConnectTimerRef.current = null;
    }
    // Capture after CONNECTED, never before, so it cannot delay the handshake.
    startCaptureIfAllowed();
    void speakIntroOnce();
  }

  function handleStageInactive(): void {
    const wasReady = stageReadyRef.current;
    stageReadyRef.current = false;
    setStageReady(false);
    // A session that dies between reps is reported, so the shell can
    // remount (reconnect) for the next one.
    if (wasReady) onStageLostRef.current?.();
  }

  function handleStageError(): void {
    stageReadyRef.current = false;
    setStageReady(false);
    setVideoUnavailable(true);
    startCaptureIfAllowed();
  }

  function handleContinueWithoutVideo(): void {
    setSlowConnect(false);
    setVideoUnavailable(true);
    startCaptureIfAllowed();
  }

  const onStageLostRef = useRef(onStageLost);
  onStageLostRef.current = onStageLost;
  const stageHandlersRef = useRef({ ready: handleStageReady, inactive: handleStageInactive });
  stageHandlersRef.current = { ready: handleStageReady, inactive: handleStageInactive };
  const handleAvatarStateChange = useCallback((state: StreamingAvatarSessionState) => {
    if (state === StreamingAvatarSessionState.CONNECTED) stageHandlersRef.current.ready();
    else if (state === StreamingAvatarSessionState.INACTIVE) stageHandlersRef.current.inactive();
  }, []);
  const stageErrorRef = useRef(handleStageError);
  stageErrorRef.current = handleStageError;
  const handleAvatarTokenError = useCallback(() => stageErrorRef.current(), []);

  // -------------------------------------------------------------------------
  // Spoken answer — the shared push-to-talk recorder (no typed path).
  // -------------------------------------------------------------------------

  const connected = stageReady || videoUnavailable;
  const canSpeak = active && connected && attemptId !== null && !finishing;

  const talkLockRef = useRef(true);
  talkLockRef.current = !canSpeak;

  const handleTranscript = useCallback((transcript: string, elapsedMs: number) => {
    setTalkError(null);
    const text = transcript.trim();
    if (!text) return;
    setSegments((current) => [...current, { text, spokenMs: Math.round(elapsedMs) }]);
  }, []);

  const {
    isRecording,
    isTranscribing,
    partialTranscript,
    startRecording,
    stopRecording,
    toggleRecording,
    releaseMicrophone,
    vocalCaptureRef,
    inputLevelRef,
  } = usePushToTalkRecorder({
    language: "en",
    sending: finishing,
    isPaused: !canSpeak,
    lockRef: talkLockRef,
    onTranscript: handleTranscript,
    onRecordingStarted: () => {
      setTalkError(null);
      if (!answerStartedRef.current) {
        answerStartedRef.current = true;
        const t = Date.now();
        answerStartedAtRef.current = t;
        setAnswerStartedAt(t);
        setNow(t);
      }
    },
    onRecordingClaimed: () => avatarRef.current?.interrupt(),
    onRejected: (reason) =>
      setTalkError(
        reason === "too-short"
          ? "Nothing was recorded. Tap the microphone, speak, then tap again to send."
          : "No speech was detected. Check that the right microphone is selected and not muted.",
      ),
    onTranscriptionFailed: (error) => {
      console.error("Drill transcription failed:", error);
      setTalkError("Could not transcribe that. Please say it again.");
    },
    onMicrophoneUnavailable: (error) => {
      console.error("Microphone unavailable:", error);
      setTalkError("A voice drill is spoken, so it needs a microphone. Allow microphone access and try again.");
    },
    audioFileName: "drill-answer.webm",
    stampVocalTurnStart: true,
  });

  // Unmount: release the microphone, the camera and the avatar. Declared
  // as in the other shells.
  useEffect(() => {
    return () => {
      releaseMicrophone();
      releaseVisualCapture();
      vocalCaptureRef.current?.detachStream();
      avatarRef.current?.stopSession();
    };
  }, [releaseMicrophone, releaseVisualCapture, vocalCaptureRef]);

  useSyncVisualSpeaking(syncSpeaking, isRecording);

  // A new rep on the SAME mounted runner (retry with a live avatar session):
  // fresh attempt, fresh answer, fresh capture, and the one retry line.
  const lastRepRef = useRef(rep);
  useEffect(() => {
    if (lastRepRef.current === rep) return;
    lastRepRef.current = rep;
    setSegments([]);
    setTalkError(null);
    setFinishError(null);
    setAnswerStartedAt(null);
    answerStartedRef.current = false;
    answerStartedAtRef.current = null;
    collectedRef.current = null;
    bodyRef.current = null;
    // Vocal totals are cumulative per capture, so each rep gets its own; the
    // recorder re-attaches the microphone to it on the next recording.
    vocalCaptureRef.current?.detachStream();
    vocalCaptureRef.current = createVocalCapture();
    beginAttempt(rep);
    if (stageReadyRef.current || videoUnavailable) startCaptureIfAllowed();
    void speakIntroOnce();
    // Keyed on the rep only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rep]);

  // -------------------------------------------------------------------------
  // Finish: stop capture -> POST -> hand the graded attempt up.
  // -------------------------------------------------------------------------

  const transcript = segments.map((s) => s.text).join(" ");
  const words = wordCount(transcript);
  const enoughToGrade = words >= MIN_GRADABLE_TRANSCRIPT_WORDS;
  const canFinish = enoughToGrade && attemptId !== null && !isRecording && !isTranscribing && !finishing;

  async function collectDelivery(): Promise<DrillDelivery> {
    if (collectedRef.current) return collectedRef.current;
    const visual = await stopVisualCapture();
    let vocal: VocalMetrics | null = null;
    try {
      vocal = (await vocalCaptureRef.current?.drain()) ?? null;
    } catch {
      vocal = null;
    }
    const collected: DrillDelivery = { cameraMode, visual, vocal };
    collectedRef.current = collected;
    return collected;
  }

  async function handleFinish(): Promise<void> {
    if (!canFinish || !attemptId) return;
    setFinishing(true);
    setFinishError(null);
    try {
      const delivery = await collectDelivery();
      const body: CompleteDrillAttemptBody = bodyRef.current ?? {
        transcript,
        spokenDurationMs: segments.reduce((sum, s) => sum + s.spokenMs, 0),
        cameraMode,
        metrics: { visual: delivery.visual, vocal: delivery.vocal },
      };
      bodyRef.current = body;
      const graded = await completeDrillAttempt(stepId, attemptId, body);
      // Microphone and camera go off with the result; the avatar session is
      // kept (keep-alive) so a retry starts without a reconnect.
      releaseMicrophone();
      releaseVisualCapture();
      vocalCaptureRef.current?.detachStream();
      avatarRef.current?.interrupt();
      onGraded(graded, delivery);
    } catch (e) {
      const err = e as DrillApiError;
      if (err.code === "GRADING_FAILED") {
        setFinishError("Grading hit a snag. Press Finish again; your answer is kept.");
      } else if (err.code === "TOO_SHORT") {
        bodyRef.current = null;
        setFinishError("That was too short to grade. Say a little more, then finish.");
      } else if (err.status === 409) {
        setFinishError("This attempt was already graded. Head back to the drill to try again.");
      } else {
        setFinishError(err.error ?? "We couldn't reach the server. Please try again.");
      }
    } finally {
      setFinishing(false);
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const maxSeconds = durationSeconds.maxSeconds;
  const elapsed = answerStartedAt === null ? 0 : Math.max(0, Math.floor((now - answerStartedAt) / 1000));
  const remaining = Math.max(0, maxSeconds - elapsed);
  const overTime = answerStartedAt !== null && remaining === 0;
  const coachLabel = `Coach ${coach.name}`;

  const idleLabel = segments.length === 0 ? "Tap to answer" : "Tap to keep going";
  // #123: same turn-status strip as the practice room, in drill wording.
  const turnState = deriveTurnState({
    avatarReady: connected,
    isRecording,
    isTranscribing,
    isPreparing: finishing,
    avatarTalking: coachSpeaking,
  });
  const progressPct = Math.min(100, Math.round((elapsed / maxSeconds) * 100));

  // Turn status, mic, Finish and errors — in the side pane's footer, or docked
  // under the coach while the pane is hidden (#126).
  const answerControls = (
    <>
          {startError ? (
            <p className="mb-2 text-sm text-copper-soft" role="alert">
              {startError}
            </p>
          ) : null}
          <TurnStatusStrip
            state={turnState}
            speakerName={coachLabel}
            levelRef={inputLevelRef}
            copyOverrides={{
              recording: { title: "Recording", hint: "Tap the mic again when you're done." },
              submitted: { title: "Got it", hint: "Turning your answer into text…" },
              preparing: { title: "Grading your answer…" },
              ...(segments.length > 0
                ? { "your-turn": { title: "Keep going or finish", hint: "Tap the mic to add more, or finish to get graded." } }
                : {}),
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <PushToTalkControl
              prominent
              nudge={turnState === "your-turn" && segments.length === 0}
              isRecording={isRecording}
              isTranscribing={isTranscribing}
              isDisabled={!canSpeak || isTranscribing}
              onToggle={toggleRecording}
              idleLabel={idleLabel}
              recordingLabel="Tap again when done"
              startAriaLabel={idleLabel}
              stopAriaLabel="Stop recording"
            />
            {segments.length > 0 ? (
              <Button color="primary" size="sm" isDisabled={!canFinish} onPress={handleFinish}>
                {finishing ? <Spinner size="sm" color="white" /> : "Finish and get graded"}
              </Button>
            ) : null}
          </div>
          {segments.length > 0 && !enoughToGrade && !isRecording && !isTranscribing ? (
            <p className="mt-2 text-xs text-light-blue">Say a bit more before you finish — a full answer is graded best.</p>
          ) : null}
          {talkError ? (
            <p className="mt-2 text-sm text-copper-soft" role="alert">
              {talkError}
            </p>
          ) : null}
          {finishError ? (
            <p className="mt-2 text-sm text-copper-soft" role="alert">
              {finishError}
            </p>
          ) : null}
    </>
  );

  return (
    <SessionRoom
      className={
        sidePaneHidden
          ? ROOM_PANE_HIDDEN_CLASS
          : "relative flex min-h-[100dvh] flex-col bg-ink text-canvas lg:h-[100dvh] lg:flex-row"
      }
    >
      <SessionStagePane
        className={
          sidePaneHidden
            ? STAGE_PANE_HIDDEN_CLASS
            : "relative flex h-[56vh] min-h-[320px] flex-col lg:h-full lg:flex-1 lg:w-[64%]"
        }
      >
        <SessionStageHeader>
          <Button
            isIconOnly
            aria-label="Leave the drill"
            variant="light"
            className="bg-ink/65 text-white backdrop-blur-md"
            onPress={onExit}
          >
            <ChevronLeft size={20} />
          </Button>
          <SessionLiveBadge label="VOICE DRILL" />
          <SidePaneToggle
            hidden={sidePaneHidden}
            onToggle={() => setSidePaneHidden((value) => !value)}
          />
        </SessionStageHeader>

        {/* Stays mounted when unavailable so a late connect can still speak. */}
        <div className={videoUnavailable ? "hidden" : "absolute inset-0"}>
          <SessionAvatar
            ref={avatarRef}
            config={avatarConfig}
            onSessionStateChange={handleAvatarStateChange}
            onSessionTokenError={handleAvatarTokenError}
          />
        </div>
        {videoUnavailable ? (
          <div className="absolute inset-0 grid place-items-center px-8 text-center" role="status">
            <p className="max-w-sm text-sm leading-6 text-white">
              The video coach couldn&apos;t connect. The scenario is on screen; answer out loud
              whenever you are ready.
            </p>
          </div>
        ) : null}
        {!connected ? (
          <div className="absolute inset-x-0 bottom-24 z-10 flex flex-col items-center gap-3 px-6 text-center">
            <Spinner color="primary" size="sm" />
            <p className="text-sm text-white">Connecting to {coachLabel}…</p>
            {slowConnect ? (
              <Button size="sm" variant="flat" className="text-white" onPress={handleContinueWithoutVideo}>
                Taking a while — continue without video
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-ink via-ink/45 to-transparent" />
        <span className="pointer-events-none absolute bottom-4 left-4 z-20 rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
          {coachLabel}
        </span>
        <SelfViewThumbnail stream={cameraStream} />
      </SessionStagePane>

      {sidePaneHidden ? (
        <SessionControlDock>
          {/* The drill is timed, so the countdown docks with the controls. */}
          <p className="mb-2 flex items-center justify-end gap-2 text-xs text-light-blue" aria-label="Time left">
            {overTime ? "Time — wrap up when you are ready" : "Time left"}
            <span className="font-mono tabular-nums text-white">{formatElapsed(remaining)}</span>
          </p>
          {answerControls}
        </SessionControlDock>
      ) : null}

      <SessionSidePane
        className={
          sidePaneHidden
            ? "hidden"
            : "relative z-10 flex w-full flex-col border-white/10 bg-ink/95 lg:h-full lg:w-[36%] lg:max-w-[570px] lg:border-l"
        }
      >
        <div className="px-5 pb-4 pt-6 sm:px-8 lg:pt-7">
          <SessionStatus
            eyebrow="Voice drill"
            title={drill.competencyLabel}
            subtitle={
              !connected
                ? "Connecting securely"
                : overTime
                  ? "Time — wrap up when you are ready"
                  : `Aim for ${durationSeconds.minSeconds}-${maxSeconds} seconds`
            }
            elapsedSeconds={elapsed}
            clockLabel={formatElapsed(remaining)}
            clockAriaLabel="Time left"
          />
          <div
            className="mt-3 h-1 w-full overflow-hidden rounded-full bg-white/10"
            role="progressbar"
            aria-label="Drill time used"
            aria-valuemin={0}
            aria-valuemax={maxSeconds}
            aria-valuenow={Math.min(elapsed, maxSeconds)}
          >
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${overTime ? "bg-level-2" : "bg-light-blue"}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-5 px-5 py-4 sm:px-8 lg:overflow-y-auto">
          <article className="max-w-[94%]" aria-label="Scenario">
            <div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold text-light-blue">
              {coachSpeaking ? <Volume2 size={13} className="animate-pulse" /> : <Sparkles size={13} />} {coachLabel}
            </div>
            {drill.question?.caseText ? (
              <p className="mb-2 whitespace-pre-wrap text-sm leading-6 text-light-blue">{drill.question.caseText}</p>
            ) : null}
            <p className="whitespace-pre-wrap text-[15px] leading-7 text-canvas">
              {drill.question?.text ?? drill.scenarioPrompt}
            </p>
            {drill.question?.sourceLabel ? (
              <p className="mt-2 text-xs text-light-blue">From your {drill.question.sourceLabel}</p>
            ) : null}
          </article>

          <aside aria-label="Technique to apply" className="rounded-xl border border-white/10 bg-ink p-4">
            <p className="flex items-center gap-2 text-xs font-bold text-light-blue">
              <Lightbulb size={14} aria-hidden="true" /> Technique to apply
            </p>
            {/* Rendered verbatim from the server (closed technique library); never composed here. */}
            <p className="mt-2 text-sm leading-6 text-white">{liveTip}</p>
          </aside>

          <div className="space-y-3" aria-label="Your answer captions">
            {segments.map((segment, index) => (
              <article
                key={index}
                className="ml-auto max-w-[88%] whitespace-pre-wrap rounded-xl rounded-br-sm bg-cwru-blue px-4 py-3 text-sm leading-6 text-white"
              >
                {segment.text}
              </article>
            ))}
            {partialTranscript ? (
              <article className="ml-auto max-w-[88%] rounded-xl rounded-br-sm border border-light-blue bg-cwru-blue px-4 py-3 text-sm leading-6 text-white">
                {partialTranscript}
              </article>
            ) : null}
            <div ref={captionsEndRef} />
          </div>
        </div>

        <div className="border-t border-white/10 bg-ink px-5 py-5 sm:px-8">
          {sidePaneHidden ? null : answerControls}
          <p className="mt-3 text-[11px] leading-4 text-light-blue">
            Answer out loud, in one go or a few pieces. Your grade appears when you finish.
          </p>
        </div>
      </SessionSidePane>

      <FaceDetectionBanner visible={active && cameraMode === "ON" && faceMissing} detail={DRILL_FACE_BANNER_DETAIL} />
    </SessionRoom>
  );
}
