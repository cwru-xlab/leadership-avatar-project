"use client";

/**
 * Device check (issue #124): after the camera choice, before anything goes
 * live. Shows a mirrored self-view (camera ON only), a live mic level meter
 * and camera / mic pickers, then an explicit Start. Nothing is recorded here,
 * and the session does not begin until Start is pressed.
 *
 * Streams opened here are a PREVIEW: every track is stopped on Start, Back
 * and unmount, because the session shell opens its own camera
 * (`useVisualCapture`) and mic (`usePushToTalkRecorder`) streams later. The
 * picked device ids are stored (`lib/session/device-preferences.ts`) so those
 * later requests open the same devices the student just tested.
 */

import YourDataNote from "@/components/session/YourDataNote";
import {
  getPreferredCameraId,
  getPreferredMicId,
  setPreferredCameraId,
  setPreferredMicId,
} from "@/lib/session/device-preferences";
import { stopStream, useReleaseMedia } from "@/lib/session/media-release";
import type { CameraMode } from "@/lib/metrics/types";
import { Button } from "@heroui/button";
import { ArrowRight, Camera, CameraOff, Check, CircleAlert, Mic } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const BAR_COUNT = 14;
/** RMS that counts as "we heard you" — just above room noise. */
const HEARD_RMS = 0.03;

type MicState = "pending" | "live" | "blocked";

export default function DeviceCheck({
  cameraMode,
  onBack,
  onStart,
  launching = false,
  launchLabel,
  sessionNoun,
}: {
  cameraMode: CameraMode;
  onBack: () => void;
  onStart: () => void;
  launching?: boolean;
  launchLabel: string;
  sessionNoun: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  // Bumped by every newer request and by `stopAll`. A `getUserMedia` that comes
  // back to a moved counter belongs to nobody, so it stops its own stream.
  const cameraRequestRef = useRef(0);
  const micRequestRef = useRef(0);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState<string>("");
  const [micId, setMicId] = useState<string>("");
  const [cameraError, setCameraError] = useState(false);
  const [micState, setMicState] = useState<MicState>("pending");
  const [level, setLevel] = useState(0);
  const [heard, setHeard] = useState(false);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
  }, []);

  const stopAll = useCallback(() => {
    cameraRequestRef.current += 1;
    micRequestRef.current += 1;
    stopMeter();
    stopStream(videoStreamRef.current);
    stopStream(micStreamRef.current);
    videoStreamRef.current = null;
    micStreamRef.current = null;
  }, [stopMeter]);

  const refreshDevices = useCallback(async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setCameras(all.filter((d) => d.kind === "videoinput" && d.deviceId));
      setMics(all.filter((d) => d.kind === "audioinput" && d.deviceId));
    } catch {
      // Pickers just stay hidden; the default devices still work.
    }
  }, []);

  const openCamera = useCallback(async (deviceId: string | null) => {
    const request = ++cameraRequestRef.current;
    stopStream(videoStreamRef.current);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          ...(deviceId ? { deviceId } : { facingMode: "user" }),
        },
      });
      if (request !== cameraRequestRef.current) {
        stopStream(stream);
        return;
      }
      videoStreamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraId(stream.getVideoTracks()[0]?.getSettings().deviceId ?? deviceId ?? "");
      setCameraError(false);
    } catch {
      if (request === cameraRequestRef.current) setCameraError(true);
    }
  }, []);

  const openMic = useCallback(
    async (deviceId: string | null) => {
      const request = ++micRequestRef.current;
      stopMeter();
      stopStream(micStreamRef.current);
      setHeard(false);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId ? { deviceId } : true,
        });
        if (request !== micRequestRef.current) {
          stopStream(stream);
          return;
        }
        micStreamRef.current = stream;
        setMicId(stream.getAudioTracks()[0]?.getSettings().deviceId ?? deviceId ?? "");
        setMicState("live");

        const Ctor =
          window.AudioContext ||
          (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        const ctx = new Ctor();
        audioCtxRef.current = ctx;
        if (ctx.state === "suspended") void ctx.resume();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const samples = new Float32Array(analyser.fftSize);
        let smoothed = 0;
        const tick = () => {
          analyser.getFloatTimeDomainData(samples);
          let sum = 0;
          for (const s of samples) sum += s * s;
          const rms = Math.sqrt(sum / samples.length);
          smoothed = Math.max(rms, smoothed * 0.85);
          setLevel(Math.min(1, smoothed / 0.2));
          if (rms > HEARD_RMS) setHeard(true);
          rafRef.current = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        if (request === micRequestRef.current) setMicState("blocked");
      }
    },
    [stopMeter],
  );

  // Open the preview once, with whatever devices were picked last time — and
  // again if the browser restores this page from its back/forward cache, where
  // `pagehide` had already switched the devices off.
  useEffect(() => {
    let left = false;
    const open = async () => {
      if (cameraMode === "ON") await openCamera(getPreferredCameraId());
      if (left) return;
      await openMic(getPreferredMicId());
      if (left) return;
      await refreshDevices();
    };
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      left = false;
      void open();
    };
    const hidden = () => {
      left = true;
    };
    window.addEventListener("pageshow", restored);
    window.addEventListener("pagehide", hidden);
    void open();
    return () => {
      left = true;
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("pagehide", hidden);
    };
    // Mount-only: re-opening on every callback identity change would flicker
    // the camera light.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useReleaseMedia(stopAll);

  const start = () => {
    if (cameraId) setPreferredCameraId(cameraId);
    if (micId) setPreferredMicId(micId);
    // No stopAll() here: the host unmounts this step once the session view
    // takes over (the cleanup above stops every track then). Stopping now
    // would leave a dead preview behind if the start request fails and the
    // student stays on this screen.
    onStart();
  };

  const back = () => {
    stopAll();
    onBack();
  };

  const litBars = Math.round(level * BAR_COUNT);
  const selectClass =
    "h-11 w-full min-w-0 rounded border border-line bg-white px-3 text-[14px] text-ink focus-visible:outline-2 focus-visible:outline-true-blue";

  return (
    <div className="grid items-stretch gap-6 lg:grid-cols-[1.1fr_1fr]" data-testid="device-check">
      {/* Stage: the live preview (or the camera-off state). */}
      <div className="relative grid min-h-[300px] place-items-center overflow-hidden rounded-xl bg-ink lg:min-h-[420px]">
        {cameraMode === "ON" && !cameraError ? (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            aria-label="Your camera preview"
            data-testid="self-view"
            className="absolute inset-0 size-full -scale-x-100 object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-3 px-6 text-center text-white/80">
            <CameraOff aria-hidden size={36} className="text-light-blue" />
            <span className="text-[15px]">
              {cameraError ? "We can't show your camera" : "Camera off for this " + sessionNoun}
            </span>
          </div>
        )}
        <span className="absolute left-4 top-4 rounded-full bg-ink/70 px-3 py-1 text-xs font-semibold text-white">
          Preview only. Nothing is recorded.
        </span>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 id="device-check-heading" className="font-display text-[28px] font-medium leading-[1.15] text-cwru-blue md:text-[30px]">
            Check your camera and mic
          </h2>
          <p className="text-[15px] leading-6 text-muted">
            Say a few words. The {sessionNoun} starts when you press {launchLabel}.
          </p>
        </div>

        {cameraMode === "ON" ? (
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <Camera aria-hidden size={16} className="text-cwru-blue" /> Camera
            </span>
            {cameraError ? (
              <span role="alert" className="flex items-start gap-2 text-[13.5px] text-copper-deep">
                <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0" />
                Your camera stopped responding. Close other apps using it, or go back and choose camera off.
              </span>
            ) : (
              <select
                className={selectClass}
                value={cameraId}
                disabled={cameras.length === 0}
                onChange={(e) => void openCamera(e.target.value)}
              >
                {cameras.length === 0 ? <option value="">Default camera</option> : null}
                {cameras.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            )}
          </label>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="device-check-mic" className="flex items-center gap-2 text-[13px] font-semibold text-ink">
            <Mic aria-hidden size={16} className="text-cwru-blue" /> Microphone
          </label>
          {micState === "blocked" ? (
            <span role="alert" className="flex items-start gap-2 text-[13.5px] text-copper-deep">
              <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0" />
              We can&apos;t access your microphone. Allow it in your browser&apos;s site settings, then try again.
            </span>
          ) : (
            <select
              id="device-check-mic"
              className={selectClass}
              value={micId}
              disabled={mics.length === 0}
              onChange={(e) => void openMic(e.target.value)}
            >
              {mics.length === 0 ? <option value="">Default microphone</option> : null}
              {mics.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microphone ${i + 1}`}
                </option>
              ))}
            </select>
          )}
          {micState === "live" ? (
            <div className="flex items-center gap-3 pt-1">
              <div
                role="meter"
                aria-label="Microphone level"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(level * 100)}
                data-testid="mic-meter"
                className="flex h-6 flex-1 items-end gap-1"
              >
                {Array.from({ length: BAR_COUNT }, (_, i) => (
                  <span
                    key={i}
                    className={`flex-1 rounded-sm ${i < litBars ? "bg-force-blue" : "bg-light-blue/40"}`}
                    style={{ height: `${30 + (i / BAR_COUNT) * 70}%` }}
                  />
                ))}
              </div>
              <span
                className={`flex shrink-0 items-center gap-1.5 text-[13px] font-semibold ${heard ? "text-level-4" : "text-muted"}`}
                aria-live="polite"
                data-testid="mic-status"
              >
                {heard ? (
                  <>
                    <Check aria-hidden size={15} strokeWidth={3} /> We can hear you
                  </>
                ) : (
                  "Say something"
                )}
              </span>
            </div>
          ) : null}
          {micState === "blocked" ? (
            <div>
              <Button size="sm" variant="bordered" onPress={() => void openMic(null)}>
                Try again
              </Button>
            </div>
          ) : null}
        </div>

        <YourDataNote />

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
          <Button className="font-semibold text-link" variant="light" onPress={back}>
            Back
          </Button>
          <Button
            className="h-11 rounded-lg px-5 font-bold"
            color="primary"
            isLoading={launching}
            endContent={<ArrowRight size={17} />}
            onPress={start}
            data-testid="device-check-start"
          >
            {launchLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
