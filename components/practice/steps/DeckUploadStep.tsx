"use client";

/**
 * Pitch-deck upload step — deliberately NOT built on ResumeStep and
 * deliberately NOT optional.
 *
 * 14-RESEARCH.md Pitfall 4: the wizard's generic step contract assumes fast,
 * mostly client-side steps. A deck upload is slow (upload + convert +
 * rasterize can take tens of seconds) and fails with specific reason+fix
 * messaging. ResumeStep is optional ("Skip for now"); this step has no skip
 * control and no "continue without a deck" path — a contributor copying
 * ResumeStep must not carry its `optional` flag across.
 *
 * Thumbnails never point at S3 URLs — only at the authenticated byte route
 * with `?v=thumb`.
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";
import { Button } from "@heroui/button";
import { Progress } from "@heroui/progress";
import { Spinner } from "@heroui/spinner";
import { ArrowRight, FileUp, Layers, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  DECK_SINGLE_REQUEST_MAX_BYTES,
  DECK_UPLOAD_CHUNK_BYTES,
} from "@/lib/deck/types";

// Note: SetupWizard only mounts the active step, so returning here remounts
// with the wizard-owned `deck` prop and the initializer restores `ready`.

export type DeckSlideMeta = {
  index: number;
  widthPx: number;
  heightPx: number;
};

/** Wizard-owned deck payload — survives back/forward (reversible). */
export type DeckUploadValue = {
  deckId: string;
  slideCount: number;
  slides: DeckSlideMeta[];
};

type UploadPhase =
  | "idle"
  | "uploading"
  | "processing"
  | "ready"
  | "rejected"
  | "failed";

type ErrorParts = {
  error: string;
  fix: string;
};

export interface DeckUploadStepProps {
  nav: SetupStepNav;
  /** Wizard-owned value — must survive back/forward (reversible). */
  deck: DeckUploadValue | null;
  onChange: (deck: DeckUploadValue | null) => void;
}

// .ppt stays pickable on purpose: the server answers it with a specific
// "re-save as .pptx or PDF" rejection instead of a silently greyed-out file.
const ACCEPT =
  ".pdf,.pptx,.ppt,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint";

/**
 * Vercel answers a request body over 4.5 MB with its own 413 (not our JSON),
 * before the route runs. Decks that big go through the chunked path, so this
 * is a fallback that still names the problem and the next step.
 */
const PAYLOAD_TOO_LARGE: ErrorParts = {
  error: "That deck was too large to send in one piece.",
  fix: "Try again with the same file. If it keeps failing, compress the pictures (PowerPoint: File → Compress Pictures) or export it as a PDF.",
};

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function parseErrorBody(raw: unknown): ErrorParts {
  const body = (raw && typeof raw === "object" ? raw : {}) as {
    error?: unknown;
    fix?: unknown;
  };
  const error =
    typeof body.error === "string" && body.error.trim()
      ? body.error.trim()
      : "That deck could not be uploaded.";
  if (typeof body.fix !== "string" || !body.fix.trim()) {
    console.warn(
      "[DeckUploadStep] response missing `fix` field — rendering generic next action",
    );
    return {
      error,
      fix: "Choose a different PDF or PowerPoint (.pptx) file and try again.",
    };
  }
  return { error, fix: body.fix.trim() };
}

export default function DeckUploadStep({
  nav,
  deck,
  onChange,
}: DeckUploadStepProps) {
  // Reversibility: remount with wizard-owned `deck` restores ready (not idle).
  const [phase, setPhase] = useState<UploadPhase>(() =>
    deck ? "ready" : "idle",
  );
  const [uploadPct, setUploadPct] = useState(0);
  const [errorParts, setErrorParts] = useState<ErrorParts | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const chunkAbortRef = useRef<AbortController | null>(null);
  // null until the server says whether PowerPoint conversion is configured;
  // until then the step keeps its default "PDF or PowerPoint" copy.
  const [pptxSupported, setPptxSupported] = useState<boolean | null>(null);

  useEffect(() => {
    return () => {
      xhrRef.current?.abort();
      chunkAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/practice/deck/capabilities", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { pptx?: unknown } | null) => {
        if (!cancelled && data && typeof data.pptx === "boolean") {
          setPptxSupported(data.pptx);
        }
      })
      .catch(() => {
        // Keep the default copy; a .pptx still gets a clear server answer.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const pdfOnly = pptxSupported === false;

  const resetToIdle = () => {
    xhrRef.current?.abort();
    xhrRef.current = null;
    chunkAbortRef.current?.abort();
    chunkAbortRef.current = null;
    onChange(null);
    setPhase("idle");
    setUploadPct(0);
    setErrorParts(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /** Shared by the single-request and chunked paths. */
  const handleUploadResult = (status: number, raw: unknown) => {
    if (status === 201) {
      const data = raw as {
        deckId?: unknown;
        slideCount?: unknown;
        slides?: unknown;
      };
      if (
        typeof data.deckId !== "string" ||
        typeof data.slideCount !== "number" ||
        !Array.isArray(data.slides)
      ) {
        setPhase("failed");
        setErrorParts({
          error: "That deck uploaded, but the response was incomplete.",
          fix: "Try uploading again. If it keeps failing, export as PDF and retry.",
        });
        return;
      }
      const slides: DeckSlideMeta[] = data.slides
        .map((slide) => {
          const s = slide as {
            index?: unknown;
            widthPx?: unknown;
            heightPx?: unknown;
          };
          if (
            typeof s.index !== "number" ||
            typeof s.widthPx !== "number" ||
            typeof s.heightPx !== "number"
          ) {
            return null;
          }
          return {
            index: s.index,
            widthPx: s.widthPx,
            heightPx: s.heightPx,
          };
        })
        .filter((s): s is DeckSlideMeta => s !== null);

      if (slides.length === 0) {
        setPhase("failed");
        setErrorParts({
          error: "That deck uploaded, but no slides came back.",
          fix: "Try uploading again, or export the deck as a PDF and retry.",
        });
        return;
      }

      onChange({
        deckId: data.deckId,
        slideCount: data.slideCount,
        slides,
      });
      setPhase("ready");
      return;
    }

    if (status === 413) {
      setErrorParts(PAYLOAD_TOO_LARGE);
      setPhase("rejected");
      return;
    }

    setErrorParts(parseErrorBody(raw));
    setPhase(status === 400 ? "rejected" : "failed");
  };

  /**
   * Decks over DECK_SINGLE_REQUEST_MAX_BYTES: Vercel caps one request body at
   * 4.5 MB, so send ~4 MB chunks to our own API, then ask it to assemble.
   * Bytes only ever go to this app's routes — never straight to S3.
   */
  const startChunkedUpload = async (file: File) => {
    const controller = new AbortController();
    chunkAbortRef.current = controller;
    const { signal } = controller;

    const fail = (parts: ErrorParts, status = 0) => {
      setErrorParts(parts);
      setPhase(status === 400 || status === 413 ? "rejected" : "failed");
    };
    const unreachable: ErrorParts = {
      error: "The upload could not reach the server.",
      fix: "Check your connection and try again with the same file.",
    };

    try {
      const startRes = await fetch("/api/practice/deck/upload/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size: file.size }),
        signal,
      });
      const started = (await readJson(startRes)) as {
        uploadId?: unknown;
        chunkBytes?: unknown;
        partCount?: unknown;
      };
      if (
        startRes.status !== 201 ||
        typeof started.uploadId !== "string" ||
        typeof started.partCount !== "number"
      ) {
        fail(parseErrorBody(started), startRes.status);
        return;
      }
      const chunkBytes =
        typeof started.chunkBytes === "number"
          ? started.chunkBytes
          : DECK_UPLOAD_CHUNK_BYTES;

      for (let index = 0; index < started.partCount; index++) {
        const chunk = file.slice(index * chunkBytes, (index + 1) * chunkBytes);
        const res = await fetch(
          `/api/practice/deck/upload/chunk?uploadId=${encodeURIComponent(started.uploadId)}&index=${index}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream" },
            body: chunk,
            signal,
          },
        );
        if (res.status !== 204) {
          fail(
            res.status === 413 ? PAYLOAD_TOO_LARGE : parseErrorBody(await readJson(res)),
            res.status,
          );
          return;
        }
        setUploadPct(
          Math.min(100, Math.round(((index + 1) / started.partCount) * 100)),
        );
      }

      setPhase("processing");
      const doneRes = await fetch("/api/practice/deck/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId: started.uploadId,
          partCount: started.partCount,
          filename: file.name,
        }),
        signal,
      });
      handleUploadResult(doneRes.status, await readJson(doneRes));
    } catch {
      if (signal.aborted) return; // resetToIdle / unmount owns the state.
      fail(unreachable);
    } finally {
      if (chunkAbortRef.current === controller) chunkAbortRef.current = null;
    }
  };

  const startUpload = (file: File) => {
    xhrRef.current?.abort();
    chunkAbortRef.current?.abort();
    setErrorParts(null);
    setUploadPct(0);
    setPhase("uploading");
    onChange(null);

    if (file.size > DECK_SINGLE_REQUEST_MAX_BYTES) {
      void startChunkedUpload(file);
      return;
    }

    const formData = new FormData();
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || event.total <= 0) return;
      setUploadPct(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    };

    xhr.upload.onload = () => {
      // Bytes are on the wire; server still converts + rasterizes.
      setUploadPct(100);
      setPhase("processing");
    };

    xhr.onerror = () => {
      setPhase("failed");
      setErrorParts({
        error: "The upload could not reach the server.",
        fix: "Check your connection and try again with the same file.",
      });
    };

    xhr.onabort = () => {
      // resetToIdle / unmount owns the state transition.
    };

    xhr.onload = () => {
      let raw: unknown = {};
      try {
        raw = JSON.parse(xhr.responseText || "{}");
      } catch {
        raw = {};
      }
      handleUploadResult(xhr.status, raw);
    };

    xhr.open("POST", "/api/practice/deck/upload");
    xhr.send(formData);
  };

  const onFilePicked = (file: File | undefined) => {
    if (!file) return;
    startUpload(file);
  };

  const busy = phase === "uploading" || phase === "processing";
  const canAdvance = phase === "ready" && !!deck;

  const statusMessage = (() => {
    switch (phase) {
      case "uploading":
        return "Uploading your deck…";
      case "processing":
        return "Rendering your slides… this takes a few seconds for a large deck.";
      case "ready":
        return deck
          ? `${deck.slideCount} slide${deck.slideCount === 1 ? "" : "s"} ready.`
          : "Deck ready.";
      case "rejected":
      case "failed":
        return errorParts?.error ?? "Upload failed.";
      default:
        return "";
    }
  })();

  return (
    <section className="mx-auto max-w-3xl" aria-labelledby="deck-upload-heading">
      <div className="rounded-xl border border-line bg-white p-6 sm:p-9">
        <div className="flex items-start gap-4">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-light-blue/32 text-link">
            <Layers size={21} />
          </div>
          <div>
            <h2
              id="deck-upload-heading"
              className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            >
              Upload your pitch deck
            </h2>
            <p className="mt-3 max-w-xl text-[15px] leading-7 text-muted">
              {pdfOnly
                ? "PDF, up to 25MB. Using PowerPoint or Google Slides? Export or download it as a PDF first."
                : "PDF or PowerPoint (.pptx), up to 25MB. Using Google Slides? File → Download → PDF."}
            </p>
          </div>
        </div>

        <div className="mt-7" aria-live="polite" aria-atomic="true">
          {(phase === "idle" || phase === "uploading" || phase === "processing") && (
            <label
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-true-blue ${
                busy
                  ? "pointer-events-none border-light-blue bg-canvas"
                  : "border-line hover:border-true-blue hover:bg-canvas"
              }`}
            >
              {busy ? (
                <Spinner color="primary" />
              ) : (
                <FileUp className="text-link" size={28} />
              )}
              <span className="mt-3 font-semibold">
                {phase === "uploading"
                  ? "Uploading your deck…"
                  : phase === "processing"
                    ? "Rendering your slides…"
                    : pdfOnly
                      ? "Choose a PDF file"
                      : "Choose a PDF or PowerPoint file"}
              </span>
              <span className="mt-1 text-sm text-muted">
                {pdfOnly ? "PDF" : "PDF or PowerPoint (.pptx)"} · up to 25 MB
              </span>
              {phase === "uploading" && (
                <div className="mt-5 w-full max-w-sm px-2">
                  <Progress
                    aria-label="Upload progress"
                    value={uploadPct}
                    classNames={{
                      indicator: "bg-true-blue",
                      track: "bg-line",
                    }}
                  />
                  <p className="mt-2 text-xs text-muted">{uploadPct}%</p>
                </div>
              )}
              {phase === "processing" && (
                <p className="mt-4 max-w-sm text-sm leading-6 text-muted">
                  Rendering your slides… this takes a few seconds for a large
                  deck.
                </p>
              )}
              <input
                ref={fileInputRef}
                className="sr-only"
                type="file"
                accept={ACCEPT}
                disabled={busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  onFilePicked(file);
                }}
              />
            </label>
          )}

          {(phase === "rejected" || phase === "failed") && errorParts && (
            <div className="rounded-xl border border-level-2/40 bg-level-2/8 p-5">
              <h3 className="font-semibold text-copper-deep">
                {errorParts.error}
              </h3>
              <p className="mt-2 text-sm leading-6 text-ink">
                {errorParts.fix}
              </p>
              <Button
                className="mt-4"
                variant="flat"
                startContent={<RefreshCw size={16} />}
                onPress={resetToIdle}
              >
                Choose a different file
              </Button>
            </div>
          )}

          {phase === "ready" && deck && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-level-4/40 bg-level-4/10 px-4 py-3 text-level-4">
                <p className="font-semibold">
                  {deck.slideCount} slide{deck.slideCount === 1 ? "" : "s"}
                </p>
                <Button
                  size="sm"
                  variant="light"
                  startContent={<RefreshCw size={14} />}
                  onPress={resetToIdle}
                >
                  Replace deck
                </Button>
              </div>
              <div className="mt-4 flex gap-3 overflow-x-auto pb-2">
                {deck.slides.map((slide) => {
                  const maxH = 96;
                  const ratio =
                    slide.widthPx > 0 && slide.heightPx > 0
                      ? slide.widthPx / slide.heightPx
                      : 16 / 9;
                  const height = maxH;
                  const width = Math.round(height * ratio);
                  return (
                    // eslint-disable-next-line @next/next/no-img-element -- authenticated byte route, not a static asset
                    <img
                      key={slide.index}
                      src={`/api/practice/deck/${deck.deckId}/slide/${slide.index}?v=thumb`}
                      alt={`Slide ${slide.index + 1}`}
                      width={width}
                      height={height}
                      loading="lazy"
                      className="shrink-0 rounded-md border border-line bg-canvas object-contain"
                      style={{ width, height }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {statusMessage && phase !== "idle" && (
            <p className="sr-only">{statusMessage}</p>
          )}
        </div>

        <div className="mt-8 flex flex-wrap justify-between gap-3 border-t border-line pt-6">
          <Button variant="light" onPress={nav.goBack} isDisabled={busy}>
            Back
          </Button>
          <Button
            color="primary"
            isDisabled={!canAdvance || busy}
            endContent={<ArrowRight size={17} />}
            onPress={nav.goNext}
          >
            Continue
          </Button>
        </div>
      </div>
    </section>
  );
}
