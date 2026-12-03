"use client";

import { stopStream, useReleaseMedia } from "@/lib/session/media-release";
import { preferredAudioConstraints } from "@/lib/session/device-preferences";
import { useState, useEffect, useRef, useCallback } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button } from "@heroui/button";
import { Chip } from "@heroui/chip";
import { Spinner } from "@heroui/spinner";
import { Input } from "@heroui/input";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  FileChartColumn,
  Languages,
  Play,
  Eye,
  Users,
  Send,
  LogOut,
  CheckCircle,
  MessageSquare,
  Clock,
  Type,
  Video,
  Mic,
  RotateCcw,
  DoorOpen } from "lucide-react";
import { CasePeopleRail, CasePeopleToggle } from "@/components/practice/CasePeopleToggle";
import { RecordingIcon } from "@/components/session/RecordingIcon";
import { TurnStatusStrip, deriveTurnState, useAvatarTalking } from "@/components/session/TurnStatus";
import { hasSpokenWords } from "@/components/session/usePushToTalkRecorder";
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
} from "@heroui/modal";
import { addToast } from "@heroui/toast";
import { useAuth } from "@/lib/auth-context";
import { useLayout } from "@/lib/layout-context";
import { routes } from "@/lib/routes";
import AvatarImage from "@/components/AvatarImage";
import PracticeHero from "@/components/practice/PracticeHero";
import type { CaseStudy, CaseAvatar, InteractionLog, RoleMessage, RoleInteraction, InteractionEvent, StartAvatarRequest, VideoAudioProfile } from "@/types";
import InteractiveAvatarWrapper, { InteractiveAvatarRef } from "@/components/HeyGenAvatar/InteractiveAvatar";
import { HeygenSessionError } from "@/lib/heygen-client";
import { StreamingAvatarSessionState } from "@/components/HeyGenAvatar/logic";
import {
  ATTEMPT_LANGUAGES,
  DEFAULT_ATTEMPT_LANGUAGE,
  resolveAttemptLanguage,
  type AttemptLanguage,
} from "@/lib/languages";
import { extractSpeakable } from "@/lib/interview/speakable";
type PageState = "intro" | "playing";
type InteractionMode = "text" | "avatar";
type SaveState = "idle" | "saving" | "saved" | "error";
interface InteractionIndexEntry {
  id: string;
  attemptNumber: number;
  mode: string;
  status: string;
  startedAt: number;
  completedAt?: number;
  totalMessages: number;
  totalTimeSeconds: number;
  evalScore?: number;
  updatedAt: string;
}

const logSignature = (log: InteractionLog) =>
  `${log.totalMessages ?? 0}:${log.events.length}:${Object.keys(log.roleInteractions).length}`;

export default function LegacyCasePage({ caseId: caseIdOverride }: { caseId?: string }) {
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { setFullScreen } = useLayout();
  const caseId = caseIdOverride ?? (params.caseId as string);
  const mountedFromLegacyCasePlay = pathname === "/case-play" || pathname.startsWith("/case-play/");
  const cohortId = searchParams.get("cohortId") || "";

  const [caseData, setCaseData] = useState<CaseStudy | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageState, setPageState] = useState<PageState>("intro");
  const [interactionLog, setInteractionLog] = useState<InteractionLog | null>(null);
  // #126: collapse the People list mid-session (session-only).
  const [peopleHidden, setPeopleHidden] = useState(false);
  const [mode, setMode] = useState<"explore" | "assessed">("assessed");
  // `ownerId` is present only on a student-authored scenario (set server-side
  // in 09-01/09-02); an admin-authored case study never has it. This is the
  // sole discriminator between the two run pipelines in this file.
  const isScenario = Boolean(caseData?.ownerId);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  // Unfinished session state
  const [unfinishedSessions, setUnfinishedSessions] = useState<InteractionIndexEntry[]>([]);
  const [resuming, setResuming] = useState(false);

  // Role interaction state
  const [selectedRole, setSelectedRole] = useState<CaseAvatar | null>(null);
  const [chatMessages, setChatMessages] = useState<Record<string, RoleMessage[]>>({});
  const [currentInput, setCurrentInput] = useState("");
  const [sending, setSending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [leavingCase, setLeavingCase] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const autoSaveRef = useRef<NodeJS.Timeout | null>(null);
  const interactionLogRef = useRef<InteractionLog | null>(null);
  const saveInFlightRef = useRef(false);
  const lastSavedSigRef = useRef<string>("");

  // Interaction mode state (text vs avatar)
  const [interactionMode, setInteractionMode] = useState<InteractionMode>("text");

  // Streaming state
  const [streamingText, setStreamingText] = useState("");
  const interactionModeRef = useRef<InteractionMode>("text");
  useEffect(() => { interactionModeRef.current = interactionMode; }, [interactionMode]);
  /** null = not loaded yet; mirrors GET /api/avatar/status */
  const [heygenAvatarConfigured, setHeygenAvatarConfigured] = useState<boolean | null>(null);
  const avatarRef = useRef<InteractiveAvatarRef>(null);
  // The language this attempt is conducted in. Constrains transcription, the
  // role's replies, and the avatar voice, so all three stay consistent.
  const [attemptLanguage, setAttemptLanguage] = useState<AttemptLanguage>(
    DEFAULT_ATTEMPT_LANGUAGE,
  );
  const [avatarConfig, setAvatarConfig] = useState<StartAvatarRequest | null>(null);
  const [avatarConfigLoading, setAvatarConfigLoading] = useState(false);

  // HeyGen avatar time limit (per cohort case assignment)
  const [avatarTimeLimitSeconds, setAvatarTimeLimitSeconds] = useState<number | null>(null);
  const [avatarTotalSeconds, setAvatarTotalSeconds] = useState<number>(0); // never resets — accumulates all avatar time
  const [avatarLimitExhausted, setAvatarLimitExhausted] = useState(false);
  const [avatarGrandfathered, setAvatarGrandfathered] = useState(false); // true = current avatar session was running when limit hit, allow it to finish
  const avatarModeStartRef = useRef<number | null>(null);
  const avatarTimerRef = useRef<NodeJS.Timeout | null>(null);
  const avatarTotalSecondsRef = useRef<number>(0);

  // Avatar portrait images (keyed by avatar id)
  const [avatarPortraits, setAvatarPortraits] = useState<Record<string, string>>({});

  // Finish confirmation modal
  const [showFinishModal, setShowFinishModal] = useState(false);

  // Push-to-talk state for avatar mode
  const [isRecording, setIsRecording] = useState(false);
  /** Mirrors `isRecording` for readers outside React's render cycle — the
   * async camera-acquisition block creates the visual engine long after this
   * state was last set and must adopt the current window, not assume silence. */
  const isRecordingRef = useRef(false);
  /** Epoch ms at which the run went live. Transcript turns are stamped with
   * `Date.now()` against this same wall clock, so it is the zero point episode
   * timestamps must be translated into. */
  const playStartedAtRef = useRef<number | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [partialTranscript, setPartialTranscript] = useState("");
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartRef = useRef<number>(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  // Level metering, used to reject clips that contain no actual speech.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const peakRmsRef = useRef<number>(0);
  /** #123: raw mic loudness for the level bars only; never stored or graded. */
  const inputLevelRef = useRef(0);
  const [avatarConnected, setAvatarConnected] = useState(false);
  const avatarTalking = useAvatarTalking(avatarRef, avatarConnected);
  const turnState = deriveTurnState({
    avatarReady: avatarConnected,
    isRecording,
    isTranscribing,
    isPreparing: sending || Boolean(streamingText),
    avatarTalking,
  });
  const recordingStartInFlightRef = useRef(false);

  // Toggle full-screen mode when entering/leaving playing state
  useEffect(() => {
    setFullScreen(pageState === "playing");
    return () => setFullScreen(false);
  }, [pageState, setFullScreen]);

  // Align UI with server HeyGen config (same env as /api/avatar/get-access-token)
  useEffect(() => {
    if (pageState !== "playing") return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/avatar/status");
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        setHeygenAvatarConfigured(Boolean(data.heygenConfigured));
      } catch {
        if (!cancelled) setHeygenAvatarConfigured(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pageState]);

  // If server reports HeyGen unavailable, do not stay in avatar mode
  useEffect(() => {
    if (pageState !== "playing") return;
    if (heygenAvatarConfigured !== false) return;
    if (interactionMode !== "avatar") return;
    setInteractionMode("text");
  }, [pageState, heygenAvatarConfigured, interactionMode]);

  // Load case data
  useEffect(() => {
    loadCase();
  }, [caseId]);

  // Runtime dispatcher (13-11): student-authored scenarios run on the engine.
  // Must be runtime — a static next.config redirect cannot tell ownerId cases
  // from legacy admin cases. Legacy (isScenario === false) is untouched.
  useEffect(() => {
    if (!caseData || !isScenario || !mountedFromLegacyCasePlay) return;
    router.replace(routes.caseStudy(caseId));
  }, [caseData, isScenario, caseId, mountedFromLegacyCasePlay, router]);

  // Fetch avatar portrait images from their linked profiles
  useEffect(() => {
    if (!caseData?.avatars) return;
    const avatarsWithProfiles = caseData.avatars.filter((a) => a.profileId);
    if (avatarsWithProfiles.length === 0) return;

    Promise.all(
      avatarsWithProfiles.map(async (avatar) => {
        try {
          const res = await fetch(`/api/profile/get?id=${encodeURIComponent(avatar.profileId!)}`);
          if (!res.ok) return null;
          const data = await res.json();
          const portrait = data.profile?.portrait;
          if (portrait) return { id: avatar.id, portrait };
        } catch {}
        return null;
      })
    ).then((results) => {
      const portraits: Record<string, string> = {};
      for (const r of results) {
        if (r) portraits[r.id] = r.portrait;
      }
      setAvatarPortraits(portraits);
    });
  }, [caseData]);

  // Load unfinished sessions once we have user + caseId
  useEffect(() => {
    if (user?.email && caseId) {
      loadUnfinishedSessions();
    }
  }, [user?.email, caseId]);

  const loadUnfinishedSessions = async () => {
    if (!user?.email) return;
    try {
      const res = await fetch(
        `/api/interaction/get?studentEmail=${encodeURIComponent(user.email)}&caseId=${encodeURIComponent(caseId)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      const inProgress = (data.logs || []).filter(
        (entry: InteractionIndexEntry) => entry.status === "in_progress"
      );
      setUnfinishedSessions(inProgress);
    } catch (err) {
      console.error("Failed to load unfinished sessions:", err);
    }
  };

  const loadCase = async () => {
    try {
      const res = await fetch(`/api/case/get?id=${encodeURIComponent(caseId)}`);
      if (!res.ok) throw new Error("Case not found");
      const data = await res.json();
      setCaseData(data.caseStudy);
    } catch (err) {
      console.error("Failed to load case:", err);
      addToast({ title: "Failed to load case", color: "danger" });
    } finally {
      setLoading(false);
    }
  };

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, selectedRole]);

  // Keep ref in sync so auto-save always has the latest log
  useEffect(() => {
    interactionLogRef.current = interactionLog;
  }, [interactionLog]);

  // Auto-save every 15 seconds for assessed mode
  useEffect(() => {
    if (pageState === "playing" && mode === "assessed") {
      autoSaveRef.current = setInterval(() => {
        if (interactionLogRef.current) {
          queueAutosave(interactionLogRef.current);
        }
      }, 15000);

      return () => {
        if (autoSaveRef.current) clearInterval(autoSaveRef.current);
      };
    }
  }, [pageState, mode]);

  // Keep avatarTotalSecondsRef in sync with state
  useEffect(() => {
    avatarTotalSecondsRef.current = avatarTotalSeconds;
  }, [avatarTotalSeconds]);

  // Cleanup avatar timer on unmount
  useEffect(() => {
    return () => {
      if (avatarTimerRef.current) clearInterval(avatarTimerRef.current);
    };
  }, []);

  // Release helper for cached mic stream
  // Bumped by every release: a `getUserMedia` that comes back to a moved counter
  // was abandoned, so it stops its own stream and never starts a recording.
  const micReleaseCountRef = useRef(0);
  const releaseMicStream = useCallback(() => {
    micReleaseCountRef.current += 1;
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder?.state === "recording") {
      // Leaving a scenario should not send a partial answer after the page closes.
      recorder.onstop = null;
      recorder.stop();
    }
    recordingStartInFlightRef.current = false;
    setIsRecording(false);
    stopStream(micStreamRef.current);
    micStreamRef.current = null;
    // Tear the meter down with the stream: its source node references it, and
    // browsers cap how many AudioContexts a page may hold open.
    if (meterTimerRef.current !== null) {
      clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    meterSourceRef.current?.disconnect();
    meterSourceRef.current = null;
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
  }, []);

  // Release the mic on every exit so the browser recording indicator clears.
  useReleaseMedia(releaseMicStream);

  // Save interaction on page unload (tab close / navigate away)
  useEffect(() => {
    const handleUnload = () => {
      const log = interactionLogRef.current;
      if (log && log.mode === "assessed") {
        navigator.sendBeacon(
          "/api/interaction/save",
          new Blob([JSON.stringify({ log })], { type: "application/json" })
        );
      }
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, []);

  // Watch for limit exhaustion — set flag without interrupting current session
  useEffect(() => {
    if (avatarTimeLimitSeconds !== null && avatarTotalSeconds >= avatarTimeLimitSeconds && !avatarLimitExhausted) {
      setAvatarLimitExhausted(true);
      // If currently in an active avatar session, let it finish
      if (interactionMode === "avatar") {
        setAvatarGrandfathered(true);
      }
    }
  }, [avatarTotalSeconds, avatarTimeLimitSeconds, avatarLimitExhausted, interactionMode]);

  // Load avatar config when role changes or when switching to avatar mode.
  // Student-authored scenario characters carry a raw HeyGen `avatarId`/
  // `voiceId` pair and need no lookup; legacy admin cases carry a
  // `profileId` and resolve through `/api/profile/get` exactly as before.
  useEffect(() => {
    if (interactionMode !== "avatar" || !selectedRole) return;
    if (selectedRole.avatarId && selectedRole.voiceId) {
      setAvatarConfigLoading(false);
      setAvatarConfig({
        quality: "low",
        avatarName: selectedRole.avatarId,
        voice: { voiceId: selectedRole.voiceId, rate: 1.05 },
        language: attemptLanguage.code,
      });
    } else if (selectedRole.profileId) {
      loadAvatarConfig(selectedRole.profileId);
    }
  }, [interactionMode, selectedRole]);

  const loadAvatarConfig = async (profileId: string) => {
    setAvatarConfigLoading(true);
    try {
      const res = await fetch(`/api/profile/get?id=${encodeURIComponent(profileId)}`);
      if (!res.ok) throw new Error("Failed to load profile");
      const data = await res.json();
      const profile: VideoAudioProfile = data.profile;
      setAvatarConfig({
        quality: profile.quality,
        avatarName: profile.avatarName,
        knowledgeId: profile.knowledgeId,
        voice: profile.voice,
        // The attempt's language wins over the profile's: it is what the
        // student chose and what the role is being told to speak.
        language: attemptLanguage.code,
      });
    } catch (err) {
      console.error("Failed to load avatar profile:", err);
      addToast({ title: "Failed to load avatar profile, using defaults", color: "warning" });
      setAvatarConfig(null);
    } finally {
      setAvatarConfigLoading(false);
    }
  };

  const saveInteraction = async (log: InteractionLog) => {
    if (log.mode !== "assessed") return;
    const sig = logSignature(log);
    setSaveState("saving");
    try {
      await fetch("/api/interaction/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ log }),
      });
      lastSavedSigRef.current = sig;
      setSaveState("saved");
      setLastSavedAt(Date.now());
    } catch (err) {
      console.error("Save failed:", err);
      setSaveState("error");
    }
  };

  /** Non-blocking autosave: skips when clean or a save is already in flight. */
  const queueAutosave = (log: InteractionLog) => {
    if (log.mode !== "assessed") return;
    if (saveInFlightRef.current) return;
    if (logSignature(log) === lastSavedSigRef.current) return;
    saveInFlightRef.current = true;
    void saveInteraction(log).finally(() => {
      saveInFlightRef.current = false;
    });
  };

  const handleStart = async (selectedMode: "explore" | "assessed") => {
    if (!user?.email || !caseData) return;

    setMode(selectedMode);

    try {
      const res = await fetch("/api/interaction/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentEmail: user.email,
          studentName: user.name,
          caseId: caseData.id,
          caseName: caseData.name,
          cohortId,
          mode: selectedMode,
          language: attemptLanguage.code,
        }),
      });

      if (!res.ok) throw new Error("Failed to start interaction");
      const data = await res.json();
      setInteractionLog(data.log);
      setChatMessages({});
      setPageState("playing");
    } catch (err) {
      console.error("Failed to start:", err);
      addToast({ title: "Failed to start session", color: "danger" });
    }
  };

  const handleResume = async (session: InteractionIndexEntry) => {
    if (!user?.email || !caseData) return;

    setResuming(true);
    try {
      const res = await fetch(
        `/api/interaction/get?studentEmail=${encodeURIComponent(user.email)}&caseId=${encodeURIComponent(caseId)}&logId=${encodeURIComponent(session.id)}`
      );
      if (!res.ok) throw new Error("Failed to load session");
      const data = await res.json();
      const log: InteractionLog = data.log;

      // Restore chat messages from the interaction log (deep copy to avoid shared references)
      const restoredMessages: Record<string, RoleMessage[]> = {};
      for (const [roleId, roleInteraction] of Object.entries(log.roleInteractions) as [string, RoleInteraction][]) {
        if (roleInteraction.messages.length > 0) {
          restoredMessages[roleId] = [...roleInteraction.messages];
        }
      }

      // Add a resume event
      log.events.push({
        type: "start_session",
        timestamp: Date.now(),
      });
      log.updatedAt = new Date().toISOString();

      setMode(log.mode as "explore" | "assessed");
      setAttemptLanguage(resolveAttemptLanguage(log.language));
      setInteractionLog(log);
      setChatMessages(restoredMessages);
      setPageState("playing");

      // Immediately save so the resume event is persisted
      if (log.mode === "assessed") {
        void saveInteraction(log);
      }

      addToast({ title: "Session resumed", color: "success" });
    } catch (err) {
      console.error("Failed to resume session:", err);
      addToast({ title: "Failed to resume session", color: "danger" });
    } finally {
      setResuming(false);
    }
  };

  const handleSelectRole = (role: CaseAvatar) => {
    if (!interactionLog) return;

    const now = Date.now();

    // If we were in another role, add exit event
    if (selectedRole && selectedRole.id !== role.id) {
      const exitEvent: InteractionEvent = {
        type: "exit_role",
        roleId: selectedRole.id,
        roleName: selectedRole.name,
        timestamp: now,
      };
      interactionLog.events.push(exitEvent);

      // Update the exitedAt for the previous role
      if (interactionLog.roleInteractions[selectedRole.id]) {
        interactionLog.roleInteractions[selectedRole.id].exitedAt = now;
      }

      // Stop avatar session when switching roles
      if (interactionMode === "avatar") {
        stopAvatarTimer();
        avatarRef.current?.stopSession();
      }
    }

    // Add enter event
    const enterEvent: InteractionEvent = {
      type: "enter_role",
      roleId: role.id,
      roleName: role.name,
      timestamp: now,
    };
    interactionLog.events.push(enterEvent);

    // Ensure role interaction exists
    if (!interactionLog.roleInteractions[role.id]) {
      interactionLog.roleInteractions[role.id] = {
        roleId: role.id,
        roleName: role.name,
        messages: [],
        enteredAt: now,
      };
    } else {
      // Re-entering an existing role
      interactionLog.roleInteractions[role.id].enteredAt = now;
      interactionLog.roleInteractions[role.id].exitedAt = undefined;
    }

    setSelectedRole(role);
    setInteractionLog({ ...interactionLog });

    // Force text mode when switching to a new role if avatar limit is exhausted
    if (avatarLimitExhausted && interactionMode === "avatar") {
      setAvatarGrandfathered(false);
      setInteractionMode("text");
    }
  };

  const stopAvatarTimer = () => {
    if (avatarTimerRef.current) {
      clearInterval(avatarTimerRef.current);
      avatarTimerRef.current = null;
    }
    avatarModeStartRef.current = null;
    // avatarTotalSeconds is NOT reset — it keeps accumulating across sessions
  };

  const startAvatarTimer = useCallback(() => {
    if (avatarTimerRef.current) return;
    avatarModeStartRef.current = Date.now();
    const baseTotal = avatarTotalSecondsRef.current;
    avatarTimerRef.current = setInterval(() => {
      if (avatarModeStartRef.current !== null) {
        setAvatarTotalSeconds(baseTotal + Math.round((Date.now() - avatarModeStartRef.current) / 1000));
      }
    }, 1000);
  }, []);

  const handleAvatarSessionStateChange = useCallback((state: StreamingAvatarSessionState) => {
    setAvatarConnected(state === StreamingAvatarSessionState.CONNECTED);
    if (state === StreamingAvatarSessionState.CONNECTED) {
      startAvatarTimer();
    } else {
      stopAvatarTimer();
    }
  }, [startAvatarTimer]);

  const handleAvatarTokenError = useCallback((err: HeygenSessionError) => {
    if (err.code === "HEYGEN_MISSING_KEY" || err.code === "HEYGEN_INVALID_KEY") {
      setHeygenAvatarConfigured(false);
      setInteractionMode("text");
      addToast({
        title: "Switched to text chat",
        description: err.message,
        color: "warning",
      });
    }
  }, []);

  const handleSwitchInteractionMode = (newMode: InteractionMode) => {
    if (newMode === interactionMode) return;
    if (!interactionLog || !selectedRole) return;

    // Block switching to avatar if limit is exhausted
    if (newMode === "avatar" && avatarLimitExhausted) return;

    if (newMode === "avatar" && heygenAvatarConfigured === false) {
      addToast({
        title: "Avatar unavailable",
        description:
          "HeyGen is not configured or the API key is invalid. Use text chat or ask your instructor to set HEYGEN_API_KEY.",
        color: "warning",
      });
      return;
    }

    const now = Date.now();

    // Log the mode switch event
    const switchEvent: InteractionEvent = {
      type: "switch_interaction_mode",
      roleId: selectedRole.id,
      roleName: selectedRole.name,
      timestamp: now,
      interactionMode: newMode,
    };
    interactionLog.events.push(switchEvent);
    setInteractionLog({ ...interactionLog });

    if (newMode === "avatar") {
      // Timer will start when the avatar session reports CONNECTED
    } else if (interactionMode === "avatar") {
      // Pause timer — total already includes this session's time via setInterval
      stopAvatarTimer();
      avatarRef.current?.stopSession();
      setAvatarGrandfathered(false);
      releaseMicStream();
    }

    setInteractionMode(newMode);
  };

  // Shared function to send a message and get AI response (used by both text and voice input)
  const sendMessageAndGetResponse = async (userMessage: string) => {
    if (!selectedRole || !interactionLog || !caseData) return;

    setSending(true);

    const now = Date.now();
    const userMsg: RoleMessage = { role: "user", content: userMessage, timestamp: now };
    const roleId = selectedRole.id;

    // Update local chat state
    setChatMessages((prev) => ({
      ...prev,
      [roleId]: [...(prev[roleId] || []), userMsg],
    }));

    // Update interaction log
    interactionLog.roleInteractions[roleId].messages.push(userMsg);
    interactionLog.events.push({
      type: "send_message",
      roleId,
      roleName: selectedRole.name,
      timestamp: now,
      messageContent: userMessage,
      messageRole: "user",
    });

    try {
      // Cap prompt growth: keep the most recent turns only. The case background
      // lives in the system message (server-side) and is unaffected by this window.
      const HISTORY_TURNS = 10;              // ~10 user+assistant exchanges
      const allMessages = interactionLog.roleInteractions[roleId].messages;
      const roleHistory = allMessages
        .slice(-HISTORY_TURNS * 2)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch("/api/interaction/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: roleHistory,
          language: attemptLanguage.code,
          systemPrompt: `Background information about this case study:\n${caseData.backgroundInfo}`,
          roleContext: {
            roleName: selectedRole.name,
            role: selectedRole.role,
            additionalInfo: selectedRole.additionalInfo,
          },
        }),
      });

      if (!res.ok) throw new Error("Chat failed");

      const reader = res.body?.getReader();
      if (!reader) throw new Error("No stream reader");
      const decoder = new TextDecoder();

      let sseBuffer = "";
      let fullText = "";
      let speakBuffer = "";
      let streamErrored = false;

      const flush = (final: boolean) => {
        const { chunks, rest } = extractSpeakable(speakBuffer);
        speakBuffer = rest;
        for (const c of chunks) {
          if (interactionModeRef.current === "avatar") avatarRef.current?.speak(c);
        }
        if (final && speakBuffer.trim()) {
          if (interactionModeRef.current === "avatar") avatarRef.current?.speak(speakBuffer.trim());
          speakBuffer = "";
        }
      };

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split("\n");
        sseBuffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let evt: { type?: string; delta?: string; content?: string };
          try {
            evt = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (evt.type === "content") {
            const piece = evt.delta ?? "";
            if (!piece) continue;
            fullText += piece;
            speakBuffer += piece;
            setStreamingText(fullText);
            flush(false);
          } else if (evt.type === "error") {
            streamErrored = true;
          }
        }
      }

      flush(true);
      setStreamingText("");

      if (streamErrored || !fullText.trim()) {
        // If we spoke any text before the error, log it as a partial message
        if (fullText.trim()) {
          const partialMsg: RoleMessage = {
            role: "assistant",
            content: fullText,
            timestamp: Date.now(),
          };
          setChatMessages((prev) => ({
            ...prev,
            [roleId]: [...(prev[roleId] || []), partialMsg],
          }));
          interactionLog.roleInteractions[roleId].messages.push(partialMsg);
          interactionLog.events.push({
            type: "receive_message",
            roleId,
            roleName: selectedRole.name,
            timestamp: Date.now(),
            messageContent: fullText,
            messageRole: "assistant",
            // Mark as partial so evaluator knows this was interrupted
            partial: true,
          } as any); // Cast needed since partial field may not be in type yet
          setInteractionLog({ ...interactionLog });
        }
        throw new Error("Chat stream failed");
      }

      const assistantMsg: RoleMessage = {
        role: "assistant",
        content: fullText,
        timestamp: Date.now(),
      };
      setChatMessages((prev) => ({
        ...prev,
        [roleId]: [...(prev[roleId] || []), assistantMsg],
      }));
      interactionLog.roleInteractions[roleId].messages.push(assistantMsg);
      interactionLog.events.push({
        type: "receive_message",
        roleId,
        roleName: selectedRole.name,
        timestamp: Date.now(),
        messageContent: fullText,
        messageRole: "assistant",
      });
      setInteractionLog({ ...interactionLog });
      return fullText;
    } catch (err) {
      console.error("Chat error:", err);
      // Stop the avatar from speaking any queued audio
      if (interactionModeRef.current === "avatar") {
        avatarRef.current?.interrupt?.();
      }
      addToast({ title: "Failed to get response", color: "danger" });
      setStreamingText("");
    } finally {
      setSending(false);
    }
  };

  // This is the only path that records a TYPED turn (REQ-44). The
  // push-to-talk path below records its own SPOKEN turn inside
  // `processRecording` and must never also count as typed — the two are
  // mutually exclusive per submission, which is exactly what makes the
  // turn-level accounting correct across a mid-session Text/Avatar switch
  // (see the file-level note at `processRecording`).
  const handleSendMessage = async () => {
    if (!currentInput.trim()) return;
    const userMessage = currentInput.trim();
    setCurrentInput("");
    await sendMessageAndGetResponse(userMessage);
  };

  // Push-to-talk handlers for avatar mode
  /** Acquire the mic once and reuse it; re-acquire if tracks were ended externally. */
  const getMicStream = async (): Promise<MediaStream | null> => {
    const existing = micStreamRef.current;
    const live = existing?.getAudioTracks().some((t) => t.readyState === "live");
    if (existing && live) return existing;
    stopStream(existing);
    const releaseCount = micReleaseCountRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: preferredAudioConstraints() });
    if (releaseCount !== micReleaseCountRef.current) {
      stopStream(stream);
      return null;
    }
    micStreamRef.current = stream;
    // Reuses the SAME audio stream the push-to-talk path already owns — no
    // second getUserMedia({ audio: true }) call. The vocal engine runs its
    // own independent AnalyserNode and does not touch startLevelMetering/
    // peakRmsRef above.
    return stream;
  };

  /**
   * Sample the mic's loudness while recording and remember the loudest moment.
   * A muted mic, or Chrome bound to the wrong input device, still produces a
   * long well-formed webm — duration and byte size cannot tell it apart from
   * speech, but the signal level can.
   */
  const startLevelMetering = (stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return; // No Web Audio: fall back to the size/duration gate alone.

      const ctx = audioCtxRef.current ?? new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === "suspended") void ctx.resume();

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      meterSourceRef.current = source;

      const samples = new Float32Array(analyser.fftSize);
      peakRmsRef.current = 0;
      meterTimerRef.current = setInterval(() => {
        analyser.getFloatTimeDomainData(samples);
        let sumSquares = 0;
        for (const s of samples) sumSquares += s * s;
        const rms = Math.sqrt(sumSquares / samples.length);
        inputLevelRef.current = rms;
        if (rms > peakRmsRef.current) peakRmsRef.current = rms;
      }, 50);
    } catch (error) {
      // Metering is a guard, not a feature — never block recording on it.
      console.warn("Level metering unavailable:", error);
    }
  };

  const stopLevelMetering = () => {
    if (meterTimerRef.current !== null) {
      clearInterval(meterTimerRef.current);
      inputLevelRef.current = 0;
      meterTimerRef.current = null;
    }
    meterSourceRef.current?.disconnect();
    meterSourceRef.current = null;
  };

  const startRecording = async () => {
    if (
      sending ||
      isTranscribing ||
      recordingStartInFlightRef.current ||
      mediaRecorderRef.current?.state === "recording"
    ) {
      return;
    }
    recordingStartInFlightRef.current = true;
    const releaseCount = micReleaseCountRef.current;
    try {
      const stream = await getMicStream();
      if (!stream) return;
      if (sending || isTranscribing) return;
      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: "audio/webm;codecs=opus",
      });
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        if (mediaRecorderRef.current === mediaRecorder) {
          mediaRecorderRef.current = null;
        }
        // Stream is cached and intentionally left live for the next recording.
        stopLevelMetering();
        void processRecording();
      };

      recordingStartRef.current = Date.now();
      avatarRef.current?.interrupt();
      startLevelMetering(stream);
      mediaRecorder.start();
      // Deliberately uncapped — see the matching note in
      // `components/interview/InterviewSessionShell.tsx`. A long answer is a
      // conciseness finding for the report, not something to truncate.
      setIsRecording(true);
    } catch (error) {
      if (releaseCount !== micReleaseCountRef.current) return;
      console.error("Error starting recording:", error);
      addToast({ title: "Could not access microphone", color: "danger" });
    } finally {
      if (releaseCount === micReleaseCountRef.current) recordingStartInFlightRef.current = false;
    }
  };

  const stopRecording = () => {
    const recorder = mediaRecorderRef.current;
    if (recorder?.state !== "recording") return;
    recorder.stop();
    setIsRecording(false);
  };

  // A near-silent clip makes gpt-4o-transcribe hallucinate — it invents a phrase
  // in a random language, which then gets sent to the LLM as a real user turn.
  // Drop anything too short, too small, or too quiet to contain speech.
  const MIN_RECORDING_MS = 400;
  const MIN_AUDIO_BYTES = 2048;
  // Peak RMS over the clip. Room noise sits near 0.001–0.005; speech peaks well
  // above 0.05 even from a quiet speaker at arm's length.
  const MIN_PEAK_RMS = 0.01;

  const processRecording = async () => {
    if (audioChunksRef.current.length === 0) return;

    const elapsedMs = Date.now() - recordingStartRef.current;
    const audioBlob = new Blob(audioChunksRef.current, { type: "audio/webm" });
    const peakRms = peakRmsRef.current;

    if (elapsedMs < MIN_RECORDING_MS || audioBlob.size < MIN_AUDIO_BYTES) {
      audioChunksRef.current = [];
      addToast({
        title: "Nothing recorded",
        description: "Tap the microphone, speak, then tap again to send.",
        color: "warning",
      });
      return;
    }

    // peakRms is 0 when metering could not run at all; don't reject on that.
    if (peakRms > 0 && peakRms < MIN_PEAK_RMS) {
      audioChunksRef.current = [];
      console.warn(`[mic] discarded silent clip (peak RMS ${peakRms.toFixed(5)})`);
      addToast({
        title: "No speech detected",
        description:
          "Your microphone picked up silence. Check that the right input device is selected and not muted.",
        color: "warning",
      });
      return;
    }

    // Q4 (this is the resolution — see 10-10-PLAN.md and 10-CONTEXT.md):
    // `interactionMode` (text/avatar) is a SEPARATE control from `cameraMode`
    // and, unlike the camera lock, it CAN be switched mid-run via
    // `handleSwitchInteractionMode`. Forcing a second locked control just to
    // make vocal accounting simple was rejected — nobody asked for that, and
    // it would make the toggle behave inconsistently with itself. Instead,
    // accounting is TURN-LEVEL with a SESSION-LEVEL verdict: every turn is
    // tagged spoken or typed the moment it happens (here, and in
    // `handleSendMessage`'s `recordTypedTurn()`), and `resolveVocalOutcome`
    // (lib/metrics/coverage.ts, consumed by the evaluation runners from
    // 10-07) decides from the AGGREGATE at finish — scored if there was
    // enough real speech, `TYPED_ONLY` if the student never spoke at all,
    // `SPEECH_TOO_SHORT` if they spoke but not enough to score reliably
    // (12-08 Task 1 checkpoint, Defect F split these two apart — they used
    // to collapse into one `TYPED_ONLY` reason, which told a student who
    // DID speak that they had typed). A mixed session is
    // therefore scored on its spoken portion only: typed turns contribute
    // nothing and subtract nothing (REQ-44). Do not "simplify" this to a
    // session-level flag — that would penalise a student who typed two
    // answers and spoke the rest.
    //
    // Fire-and-forget, never awaited — the live transcription latency the
    // student feels must be unchanged. A clip rejected by either guard above
    // is not a spoken turn and must never reach here.

    setIsTranscribing(true);

    try {
      const formData = new FormData();
      formData.append("audio", audioBlob, "recording.webm");
      formData.append("language", attemptLanguage.code);

      const response = await fetch("/api/audio/transcribe", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) throw new Error("Transcription failed");

      const reader = response.body?.getReader();
      if (!reader) throw new Error("No reader available");
      const decoder = new TextDecoder();

      let buffer = "";
      let transcribedText = "";
      let transcriptionFailed = false;
      let finished = false;

      setPartialTranscript("");

      while (!finished) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let data: { type?: string; text?: string; delta?: string };
          try {
            data = JSON.parse(line.slice(6));
          } catch (parseError) {
            console.error("Error parsing transcription frame:", parseError);
            continue;
          }
          if (data.type === "delta") {
            transcribedText = data.text ?? transcribedText;
            setPartialTranscript(transcribedText);   // show it as it arrives
          } else if (data.type === "done") {
            transcribedText = data.text ?? transcribedText;
            setPartialTranscript(transcribedText);
            finished = true;                          // now actually exits the outer loop
            break;
          } else if (data.type === "error") {
            transcriptionFailed = true;
            finished = true;
            break;
          }
        }
      }
      void reader.cancel().catch(() => {});           // release the body early

      if (transcriptionFailed) throw new Error("Transcription error");

      if (hasSpokenWords(transcribedText)) {
        await sendMessageAndGetResponse(transcribedText.trim());
      } else {
        // Near-silence can transcribe as bare punctuation; don't send it (#123).
        addToast({
          title: "No speech detected",
          description: "Check that the right microphone is selected and not muted.",
          color: "warning",
        });
      }
    } catch (error) {
      console.error("Error processing recording:", error);
      addToast({ title: "Failed to transcribe audio", color: "danger" });
    } finally {
      setIsTranscribing(false);
      setPartialTranscript("");
    }
  };

  const toggleRecording = () => {
    if (mediaRecorderRef.current?.state === "recording") {
      stopRecording();
      return;
    }
    void startRecording();
  };

  const handleFinish = async () => {
    if (!interactionLog) return;

    setFinishing(true);
    try {
      // Clear auto-save
      if (autoSaveRef.current) clearInterval(autoSaveRef.current);

      // Stop avatar session if active
      if (interactionMode === "avatar") {
        stopAvatarTimer();
        avatarRef.current?.stopSession();
      }

      releaseMicStream();

      const res = await fetch("/api/interaction/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ log: interactionLog }),
      });

      if (!res.ok) throw new Error("Failed to finish");

      addToast({
        title: mode === "assessed"
          ? "Session completed! Your evaluation is being processed."
          : "Explore session completed.",
        color: "success",
      });

      router.push(routes.caseStudies());
    } catch (err) {
      console.error("Finish error:", err);
      addToast({ title: "Failed to end session", color: "danger" });
    } finally {
      setFinishing(false);
    }
  };

  /** Leave the case without submitting; progress stays in_progress on server (assessed). */
  const handleSaveAndExit = async () => {
    setLeavingCase(true);
    try {
      if (autoSaveRef.current) {
        clearInterval(autoSaveRef.current);
        autoSaveRef.current = null;
      }
      if (interactionMode === "avatar") {
        stopAvatarTimer();
        avatarRef.current?.stopSession();
        setAvatarGrandfathered(false);
      }
      releaseMicStream();
      const log = interactionLogRef.current;
      if (log?.mode === "assessed") {
        await saveInteraction(log);
      }
      addToast({
        title: "Progress saved",
        description:
          mode === "assessed"
            ? "Continue later from My Cases. Nothing was submitted for grading."
            : "You can open this case again when you are ready.",
        color: "success",
      });
      router.push(routes.caseStudies());
    } catch (err) {
      console.error("Save and exit failed:", err);
      addToast({
        title: "Could not save before leaving",
        description: "Check your connection and try again.",
        color: "danger",
      });
    } finally {
      setLeavingCase(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  // Check if current role has an avatar configured for avatar mode — either
  // a student-scenario avatarId/voiceId pair or a legacy admin profileId.
  const roleHasAvatarProfile =
    (selectedRole?.avatarId != null && selectedRole?.voiceId != null) ||
    selectedRole?.profileId != null;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Spinner size="lg" label="Loading case..." />
      </div>
    );
  }

  if (!caseData) {
    return (
      <div className="max-w-4xl mx-auto text-center py-12">
        <p className="text-copper-deep text-lg mb-4">Case not found</p>
        <Button onPress={() => router.push(routes.caseStudies())} startContent={<ArrowLeft className="w-4 h-4" />}>
          Back to Cases
        </Button>
      </div>
    );
  }

  // Student-authored scenario: redirect in flight — show the same loading
  // spinner the page already uses while caseData is fetching.
  if (isScenario) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Spinner size="lg" label="Loading case..." />
      </div>
    );
  }

  // INTRO PAGE
  if (pageState === "intro") {
    const characterCount = caseData.avatars?.length ?? 0;

    return (
      <div className="flex flex-col gap-6">
        <PracticeHero
          backHref={routes.caseStudies()}
          backLabel="Case studies"
          description="A live case: talk to each character, decide what to recommend, then get a scored report."
          facts={[
            { icon: Users, label: `${characterCount} character${characterCount === 1 ? "" : "s"}` },
            { icon: FileChartColumn, label: "Scored report" },
          ]}
          icon={Briefcase}
          title={caseData.name}
        />

        {unfinishedSessions.length > 0 && (
          <section
            aria-labelledby="case-unfinished-heading"
            className="flex flex-col gap-3 rounded-2xl border border-level-2/45 bg-level-2/10 p-5"
          >
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-level-2">
                <RotateCcw aria-hidden size={19} strokeWidth={1.75} />
              </span>
              <div className="flex flex-col">
                <h2 className="text-base font-semibold text-ink" id="case-unfinished-heading">
                  Pick up where you left off
                </h2>
                <p className="text-[13px] text-muted">
                  Sessions you closed before finishing wait here.
                </p>
              </div>
            </div>
            <ul className="flex flex-col gap-2">
              {unfinishedSessions.map((session) => (
                <li
                  key={session.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-4 py-3"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-semibold text-ink">
                      {session.mode === "assessed" ? `Attempt #${session.attemptNumber}` : "Explore"}
                      <span className="font-normal text-muted"> · {session.totalMessages} messages</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                      <Clock aria-hidden className="size-3" />
                      Started {new Date(session.startedAt).toLocaleString()}
                    </span>
                  </div>
                  <button
                    className="inline-flex items-center gap-1 rounded-md text-sm font-bold text-link hover:underline focus-visible:outline-true-blue disabled:opacity-50"
                    disabled={resuming}
                    type="button"
                    onClick={() => handleResume(session)}
                  >
                    {resuming ? "Resuming…" : "Continue"}
                    <ArrowRight aria-hidden size={15} strokeWidth={2.5} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section
          aria-labelledby="case-situation-heading"
          className="flex flex-col gap-3 rounded-2xl border border-line bg-white p-6"
        >
          <h2 className="font-display text-xl font-medium text-cwru-blue" id="case-situation-heading">
            The situation
          </h2>
          <p className="max-w-[58ch] whitespace-pre-wrap text-[15px] leading-7 text-ink">
            {caseData.backgroundInfo}
          </p>
        </section>

        {characterCount > 0 && (
          <section aria-labelledby="case-people-heading" className="flex flex-col gap-3">
            <h2 className="font-display text-xl font-medium text-cwru-blue" id="case-people-heading">
              People you can talk to
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {caseData.avatars.map((avatar) => (
                <li
                  key={avatar.id}
                  className="flex items-center gap-3.5 rounded-2xl border border-line bg-white p-4"
                >
                  <AvatarImage
                    portrait={avatarPortraits[avatar.id]}
                    name={avatar.name}
                    size={48}
                    className="shrink-0"
                  />
                  <div className="flex min-w-0 flex-col">
                    <p className="truncate font-semibold text-ink">{avatar.name}</p>
                    <p className="truncate text-sm text-muted">{avatar.role}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Language is fixed for the whole attempt: it pins transcription, the
            roles' replies, and the avatar voice together. Resuming an attempt
            restores its language rather than offering the choice again. */}
        <section
          aria-label="Start the case"
          className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-6 md:flex-row md:items-end md:justify-between"
        >
          <div className="flex flex-col gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink" id="case-language-label">
              <Languages aria-hidden className="size-4 text-link" />
              Conduct this attempt in
            </span>
            <div aria-labelledby="case-language-label" className="flex flex-wrap gap-2" role="group">
              {ATTEMPT_LANGUAGES.map((lang) => {
                const selected = lang.code === attemptLanguage.code;

                return (
                  <button
                    key={lang.code}
                    aria-pressed={selected}
                    className={`rounded-full border px-3 py-1 text-[13px] transition-colors focus-visible:outline-true-blue ${
                      selected
                        ? "border-cwru-blue bg-cwru-blue font-semibold text-white"
                        : "border-line bg-white text-ink hover:border-true-blue"
                    }`}
                    type="button"
                    onClick={() => setAttemptLanguage(lang)}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2 md:items-end">
            <div className="flex flex-wrap gap-3">
              <Button
                className="font-semibold"
                startContent={<Eye className="size-4" />}
                variant="bordered"
                onPress={() => handleStart("explore")}
              >
                Explore first
              </Button>
              <Button
                className="font-semibold"
                color="primary"
                startContent={<Play className="size-4" />}
                onPress={() => handleStart("assessed")}
              >
                Start
              </Button>
            </div>
            <p className="text-[13px] text-muted">Explore isn&apos;t scored. Start begins a scored attempt.</p>
          </div>
        </section>
      </div>
    );
  }

  // PLAYING PAGE
  const currentRoleMessages = selectedRole ? (chatMessages[selectedRole.id] || []) : [];

  return (
    <div className="relative flex h-full gap-4 p-4">
      {peopleHidden ? <CasePeopleRail onShow={() => setPeopleHidden(false)} /> : null}
      {/* Left sidebar - Roles. Stays mounted while hidden (#126). */}
      <div className={peopleHidden ? "hidden" : "w-64 shrink-0 flex flex-col gap-3"}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">People in this case</h2>
          <div className="flex items-center gap-1">
            <Chip size="sm" variant="flat" color={mode === "assessed" ? "primary" : "default"}>
              {mode === "assessed" ? "Assessed" : "Explore"}
            </Chip>
            <CasePeopleToggle hidden={false} onToggle={() => setPeopleHidden(true)} />
          </div>
        </div>
        {mode === "assessed" && (
          <p className="text-xs text-muted">
            Progress auto-saves every 15s. You can close this page and continue later.
          </p>
        )}
        {mode === "assessed" && (
          <p className={`text-xs ${saveState === "error" ? "text-copper-deep" : "text-muted"}`}>
            {saveState === "saving" && "Saving..."}
            {saveState === "saved" && `Saved at ${lastSavedAt ? new Date(lastSavedAt).toLocaleTimeString() : "just now"}`}
            {saveState === "error" && "Auto-save failed. We will retry shortly."}
            {saveState === "idle" && "Autosave is ready."}
          </p>
        )}
        {heygenAvatarConfigured === false && (
          <p className="text-xs text-ink">
            Avatar mode is unavailable (HeyGen API key missing or invalid on the server). Text chat still works.
          </p>
        )}

        <div className="flex flex-col gap-2 flex-1 overflow-y-auto px-1 -mx-1">
          {caseData.avatars?.map((avatar) => {
            const msgCount = (chatMessages[avatar.id] || []).length;
            const isSelected = selectedRole?.id === avatar.id;
            return (
              <button
                key={avatar.id}
                type="button"
                aria-pressed={isSelected}
                className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-true-blue ${
                  isSelected ? "border-cwru-blue bg-light-blue/20" : "border-line bg-white hover:border-link"
                }`}
                onClick={() => handleSelectRole(avatar)}
              >
                  <div className="flex items-center gap-3">
                    <AvatarImage
                      portrait={avatarPortraits[avatar.id]}
                      name={avatar.name}
                      size={32}
                      className="shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-sm">{avatar.name}</p>
                      <p className="text-xs text-muted line-clamp-1">{avatar.role}</p>
                      {msgCount > 0 && (
                        <div className="flex items-center gap-1 mt-1">
                          <MessageSquare className="w-3 h-3 text-muted" />
                          <span className="text-xs text-muted">{msgCount} messages</span>
                        </div>
                      )}
                    </div>
                  </div>
                </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 w-full shrink-0">
          <Button
            variant="bordered"
            color="default"
            startContent={<DoorOpen className="w-4 h-4" />}
            onPress={handleSaveAndExit}
            isLoading={leavingCase}
            isDisabled={finishing}
            className="w-full"
          >
            Save &amp; exit
          </Button>
          <p className="px-0.5 text-center text-xs leading-snug text-muted">
            Returns to Case studies without submitting. Your attempt stays in progress.
          </p>
          <Button
            color="primary"
            startContent={<CheckCircle className="w-4 h-4" />}
            onPress={() => setShowFinishModal(true)}
            isLoading={finishing}
            isDisabled={leavingCase}
            className="w-full"
          >
            I&apos;m finished
          </Button>
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-white">
        {!selectedRole ? (
          <div className="flex-1 flex items-center justify-center text-muted">
            <div className="text-center">
              <Users className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <p className="text-lg">Select a person to talk to</p>
              <p className="text-sm">Choose from the roles on the left</p>
            </div>
          </div>
        ) : interactionMode === "avatar" && avatarLimitExhausted && !avatarGrandfathered ? (
          /* ── Avatar limit exhausted screen ── */
          <div className="flex-1 flex items-center justify-center bg-canvas">
            <div className="text-center max-w-md px-6">
              <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-copper/[0.06] flex items-center justify-center">
                <Video className="w-8 h-8 text-copper-deep" />
              </div>
              <h3 className="text-xl font-semibold text-ink mb-2">Avatar Time Used Up</h3>
              <p className="text-muted mb-6">
                You have used all {avatarTimeLimitSeconds !== null ? avatarTimeLimitSeconds / 60 : 0} minutes of avatar interaction for this case. You can continue the case study using text chat.
              </p>
              <Button
                color="primary"
                onPress={() => setInteractionMode("text")}
                startContent={<Type className="w-4 h-4" />}
              >
                Continue with Text
              </Button>
            </div>
          </div>
        ) : interactionMode === "avatar" ? (
          /* ── Immersive avatar mode: video fills the area, UI floats on top ── */
          <div className="relative flex-1 bg-black overflow-hidden">
            {/* Background video layer */}
            {avatarConfigLoading ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <Spinner size="lg" label="Loading avatar..." className="text-white" />
              </div>
            ) : (
              <div className="absolute inset-0">
                <InteractiveAvatarWrapper
                  ref={avatarRef}
                  config={avatarConfig ?? undefined}
                  showHistory={false}
                  autoStart={true}
                  cleanMode={true}
                  onSessionStateChange={handleAvatarSessionStateChange}
                  onSessionTokenError={handleAvatarTokenError}
                />
              </div>
            )}

            {/* Floating header */}
            <div className="absolute top-0 left-0 right-0 z-10 p-3 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent">
              <div>
                <p className="font-semibold text-white">{selectedRole.name}</p>
                <p className="text-sm text-white/70">{selectedRole.role}</p>
              </div>
              <div className="flex items-center gap-2">
                {roleHasAvatarProfile && (
                  <div className="flex items-center gap-2">
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="flat"
                        className="bg-white/10 text-white/70"
                        onPress={() => handleSwitchInteractionMode("text")}
                        startContent={<Type className="w-3 h-3" />}
                      >
                        Text
                      </Button>
                      {(() => {
                        const limitExhausted = avatarLimitExhausted;
                        const avatarUnavailable = heygenAvatarConfigured !== true;
                        return (
                          <Button
                            size="sm"
                            variant="flat"
                            className="bg-white/20 text-white"
                            onPress={() => handleSwitchInteractionMode("avatar")}
                            startContent={<Video className="w-3 h-3" />}
                            isDisabled={limitExhausted || avatarUnavailable}
                          >
                            Avatar
                          </Button>
                        );
                      })()}
                    </div>
                    {avatarTimeLimitSeconds !== null && (
                      <span className={`text-xs font-medium ${avatarLimitExhausted ? "text-copper-deep" : "text-white/60"}`}>
                        {avatarLimitExhausted
                          ? "Limit reached"
                          : (() => {
                              const remaining = avatarTimeLimitSeconds - avatarTotalSeconds;
                              return remaining < 60
                                ? `${remaining}s left`
                                : `${Math.floor(remaining / 60)}m left`;
                            })()
                        }
                      </span>
                    )}
                  </div>
                )}
                <Button
                  size="sm"
                  variant="flat"
                  className="bg-white/10 text-white/70 hover:bg-white/20"
                  startContent={<LogOut className="w-4 h-4" />}
                  onPress={() => {
                    if (interactionLog && selectedRole) {
                      const now = Date.now();
                      interactionLog.events.push({
                        type: "exit_role",
                        roleId: selectedRole.id,
                        roleName: selectedRole.name,
                        timestamp: now,
                      });
                      if (interactionLog.roleInteractions[selectedRole.id]) {
                        interactionLog.roleInteractions[selectedRole.id].exitedAt = now;
                      }
                      setInteractionLog({ ...interactionLog });
                    }
                    stopAvatarTimer();
                    avatarRef.current?.stopSession();
                    setAvatarGrandfathered(false);
                    releaseMicStream();
                    setSelectedRole(null);
                  }}
                >
                  All people
                </Button>
              </div>
            </div>

            {/* Floating input area */}
            <div className="absolute bottom-0 left-0 right-0 z-10 p-4 bg-gradient-to-t from-black/60 to-transparent">
              <div className="flex flex-col items-center gap-2">
                {(isRecording || isTranscribing || partialTranscript) && partialTranscript && (
                  <div className="max-w-lg mb-1 px-3 py-1.5 rounded-full bg-black/50 backdrop-blur-sm">
                    <p className="text-sm text-white/90 text-center line-clamp-2">{partialTranscript}</p>
                  </div>
                )}
                <div className="w-full max-w-md">
                  <TurnStatusStrip
                    state={turnState}
                    speakerName={selectedRole.name}
                    levelRef={inputLevelRef}
                    copyOverrides={{
                      "your-turn": { title: "Your turn", hint: "Tap the mic below to talk." },
                    }}
                  />
                </div>
                <Button
                  size="lg"
                  color={isRecording ? "success" : "primary"}
                  className={`rounded-full w-14 h-14 transition-all shadow-lg ${isRecording ? "scale-110" : ""}`}
                  isIconOnly
                  isDisabled={sending || isTranscribing}
                  onPress={toggleRecording}
                  aria-label={isRecording ? "Stop recording and send answer" : "Start recording answer"}
                >
                  {isRecording ? (
                    <RecordingIcon className="w-5 h-5" />
                  ) : isTranscribing ? (
                    <Spinner size="sm" color="white" />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </Button>
              </div>
            </div>
          </div>
        ) : (
          /* ── Standard text mode layout ── */
          <>
            {/* Chat header */}
            <div className="p-4 border-b border-line bg-canvas flex items-center justify-between">
              <div>
                <p className="font-semibold">{selectedRole.name}</p>
                <p className="text-sm text-muted">{selectedRole.role}</p>
              </div>
              <div className="flex items-center gap-2">
                {roleHasAvatarProfile && (
                  <div className="flex items-center gap-2">
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="flat"
                        color="primary"
                        onPress={() => handleSwitchInteractionMode("text")}
                        startContent={<Type className="w-3 h-3" />}
                      >
                        Text
                      </Button>
                      {(() => {
                        const limitExhausted = avatarLimitExhausted;
                        const avatarUnavailable = heygenAvatarConfigured !== true;
                        return (
                          <Button
                            size="sm"
                            variant="flat"
                            color="default"
                            onPress={() => handleSwitchInteractionMode("avatar")}
                            startContent={<Video className="w-3 h-3" />}
                            isDisabled={limitExhausted || avatarUnavailable}
                          >
                            Avatar
                          </Button>
                        );
                      })()}
                    </div>
                    {avatarTimeLimitSeconds !== null && (
                      <span className={`text-xs font-medium ${avatarLimitExhausted ? "text-copper-deep" : "text-muted"}`}>
                        {avatarLimitExhausted
                          ? "Limit reached"
                          : (() => {
                              const remaining = avatarTimeLimitSeconds - avatarTotalSeconds;
                              return remaining < 60
                                ? `${remaining}s left`
                                : `${Math.floor(remaining / 60)}m left`;
                            })()
                        }
                      </span>
                    )}
                  </div>
                )}
                <Button
                  size="sm"
                  variant="light"
                  startContent={<LogOut className="w-4 h-4" />}
                  onPress={() => {
                    if (interactionLog && selectedRole) {
                      const now = Date.now();
                      interactionLog.events.push({
                        type: "exit_role",
                        roleId: selectedRole.id,
                        roleName: selectedRole.name,
                        timestamp: now,
                      });
                      if (interactionLog.roleInteractions[selectedRole.id]) {
                        interactionLog.roleInteractions[selectedRole.id].exitedAt = now;
                      }
                      setInteractionLog({ ...interactionLog });
                    }
                    releaseMicStream();
                    setSelectedRole(null);
                  }}
                >
                  All people
                </Button>
              </div>
            </div>

            {/* Messages */}
            {avatarLimitExhausted && roleHasAvatarProfile && (
              <div className="p-4 border-b border-line bg-level-2/10 flex items-start gap-3">
                <Video className="w-5 h-5 text-level-2 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-ink text-sm">Avatar time limit reached</p>
                  <p className="text-xs text-ink mt-0.5">
                    You have used all {avatarTimeLimitSeconds !== null ? avatarTimeLimitSeconds / 60 : 0} minutes of avatar interaction for this case. You can continue with text mode.
                  </p>
                </div>
              </div>
            )}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {currentRoleMessages.length === 0 && (
                <div className="text-center text-muted py-8">
                  <p>Start a conversation with {selectedRole.name}</p>
                </div>
              )}
              {currentRoleMessages.map((msg, idx) => (
                <div
                  key={idx}
                  className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[80%] p-3 rounded-lg ${
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "bg-canvas"
                    }`}
                  >
                    <p className="text-sm whitespace-pre-wrap">{msg.content}</p>
                    <p className={`text-xs mt-1 ${msg.role === "user" ? "text-primary-foreground/60" : "text-muted"}`}>
                      {new Date(msg.timestamp).toLocaleTimeString()}
                    </p>
                  </div>
                </div>
              ))}
              {sending && (
                <div className="flex justify-start">
                  <div className="bg-canvas p-3 rounded-lg max-w-[80%]">
                    {streamingText ? (
                      <p className="text-sm whitespace-pre-wrap">{streamingText}</p>
                    ) : (
                      <Spinner size="sm" />
                    )}
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Text input */}
            <div className="p-4 border-t border-line">
              <div className="flex gap-2">
                <Input
                  placeholder={`Message ${selectedRole.name}...`}
                  value={currentInput}
                  onValueChange={setCurrentInput}
                  onKeyDown={handleKeyDown}
                  isDisabled={sending}
                  className="flex-1"
                />
                <Button
                  isIconOnly
                  color="primary"
                  onPress={handleSendMessage}
                  isLoading={sending}
                  isDisabled={!currentInput.trim()}
                >
                  <Send className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Finish confirmation modal */}
      <Modal isOpen={showFinishModal} onClose={() => setShowFinishModal(false)} size="sm">
        <ModalContent>
          <ModalHeader>End This Session?</ModalHeader>
          <ModalBody>
            <p className="text-muted">
              Are you sure you&apos;re finished with the entire case? Submitting now ends this attempt and it will no longer appear under Unfinished Sessions.
            </p>
            <p className="text-muted">
              You won&apos;t be able to continue this conversation or make any changes after submission.
              {mode === "assessed" && (
                <span className="block mt-2 font-medium text-level-2">
                  This is an assessed attempt. Submission will trigger evaluation.
                </span>
              )}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="light" onPress={() => setShowFinishModal(false)}>
              Keep Going
            </Button>
            <Button
              color="danger"
              onPress={() => {
                setShowFinishModal(false);
                handleFinish();
              }}
              isLoading={finishing}
            >
              Yes, I&apos;m finished
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

    </div>
  );
}
