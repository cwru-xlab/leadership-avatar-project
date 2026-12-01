"use client";

/**
 * Job-posting step (quick task 003 / GitHub issue #56).
 *
 * Modelled on `ResumeStep.tsx` — same card chrome, same `nav` contract, same
 * Back / "Skip for now" / Continue footer, same `addToast` error surface.
 * Optional: skipping leaves the interview on the role and industry the student
 * already picked.
 *
 * Two intake paths, one callback: PASTE yields text with a null id; UPLOAD
 * yields both an opaque server-issued id and the extracted text. The
 * client-side PDF/size pre-checks below are a courtesy only — the server
 * (`lib/interview/document-intake.ts`) is the authority, and it checks the
 * actual `%PDF-` bytes rather than the browser's forgeable MIME type. A PDF
 * over 4 MB is read in the browser and only its text is uploaded (see
 * `pdf-upload.ts`); the attached card says so.
 *
 * The confirmation panel's claims are deliberately narrow. Quick task 003
 * decision 2: the posting is interviewer context only. It is NOT sent to the
 * evaluator and does NOT affect the report in this version, and the panel must
 * say so. Do not add promises of matching, gap analysis, keyword scoring, or
 * tailored feedback to this copy without shipping the behavior first.
 */

import YourDataNote from "@/components/session/YourDataNote";
import type { SetupStepNav } from "@/components/practice/SetupWizard";
import { Button } from "@heroui/button";
import { Spinner } from "@heroui/spinner";
import { Textarea } from "@heroui/input";
import { addToast } from "@heroui/toast";
import {
  ArrowRight,
  BriefcaseBusiness,
  FileCheck2,
  FileUp,
  Info,
} from "lucide-react";
import { type ChangeEvent, useState } from "react";

import {
  PDF_ACCEPT,
  SIGNED_OUT_MESSAGE,
  isSignedOut,
  looksLikePdf,
  sendInterviewPdf,
  signInAgainHref,
  uploadFailureMessage,
} from "@/components/practice/steps/pdf-upload";

const MAX_JOB_DESCRIPTION_SIZE_BYTES = 10 * 1024 * 1024;
// This text is included in every chat turn, so keep the client payload aligned
// with the server's per-turn prompt ceiling.
const MAX_JOB_DESCRIPTION_TEXT_LENGTH = 60_000;

export interface JobDescriptionStepProps {
  nav: SetupStepNav;
  jobDescriptionId: string | null;
  jobDescriptionText: string;
  jobDescriptionFileName?: string;
  onJobDescriptionChange: (next: {
    jobDescriptionId: string | null;
    jobDescriptionText: string;
    jobDescriptionFileName?: string;
  }) => void;
}

export default function JobDescriptionStep({
  nav,
  jobDescriptionId,
  jobDescriptionText,
  jobDescriptionFileName,
  onJobDescriptionChange,
}: JobDescriptionStepProps) {
  const [uploading, setUploading] = useState(false);
  // A PDF over the direct-upload size was read here and only its text saved.
  const [readOnDevice, setReadOnDevice] = useState(false);
  const [pasted, setPasted] = useState(
    jobDescriptionId ? "" : jobDescriptionText,
  );

  const attached = Boolean(jobDescriptionText.trim());

  const uploadJobDescription = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!looksLikePdf(file)) {
      addToast({ title: "Choose a PDF of the posting", color: "warning" });
      return;
    }
    if (file.size > MAX_JOB_DESCRIPTION_SIZE_BYTES) {
      addToast({
        title: "Your PDF must be 10 MB or smaller",
        color: "warning",
      });
      return;
    }

    setUploading(true);
    try {
      const { response, data, readOnDevice: readHere } = await sendInterviewPdf<{
        jobDescriptionId?: string;
        jobDescriptionText?: string;
      }>(file, "/api/interview/upload-job-description", {
        notPdf: "The uploaded job posting file is not a valid PDF",
        scanned:
          "No readable text was found in that PDF. It looks like a scan or photo. Upload a text-based job posting PDF.",
      });
      if (
        !response.ok ||
        !data.jobDescriptionId ||
        typeof data.jobDescriptionText !== "string"
      ) {
        if (isSignedOut(response)) {
          addToast({
            title: "Job posting upload failed",
            description: SIGNED_OUT_MESSAGE,
            color: "danger",
            endContent: (
              <a
                className="shrink-0 text-sm font-semibold text-link underline"
                href={signInAgainHref()}
              >
                Sign in again
              </a>
            ),
          });
          return;
        }
        throw new Error(uploadFailureMessage(response, data.error));
      }
      setReadOnDevice(readHere);
      setPasted("");
      onJobDescriptionChange({
        jobDescriptionId: data.jobDescriptionId,
        jobDescriptionText: data.jobDescriptionText
          .trim()
          .slice(0, MAX_JOB_DESCRIPTION_TEXT_LENGTH),
        jobDescriptionFileName: file.name,
      });
      addToast({ title: "Job posting ready", color: "success" });
    } catch (error) {
      addToast({
        title: "Job posting upload failed",
        description: error instanceof Error ? error.message : undefined,
        color: "danger",
      });
    } finally {
      setUploading(false);
    }
  };

  const savePasted = () => {
    const text = pasted.trim();
    if (!text) {
      addToast({ title: "Paste the posting first", color: "warning" });
      return;
    }
    onJobDescriptionChange({
      jobDescriptionId: null,
      jobDescriptionText: text.slice(0, MAX_JOB_DESCRIPTION_TEXT_LENGTH),
      jobDescriptionFileName: undefined,
    });
    addToast({ title: "Job posting ready", color: "success" });
  };

  const clearPosting = () => {
    setPasted("");
    onJobDescriptionChange({
      jobDescriptionId: null,
      jobDescriptionText: "",
      jobDescriptionFileName: undefined,
    });
  };

  return (
    <section
      className="mx-auto max-w-3xl"
      aria-labelledby="job-description-heading"
    >
      <div className="rounded-xl border border-line bg-white p-6 sm:p-9">
        <div className="flex items-start gap-4">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-light-blue/32 text-link">
            <BriefcaseBusiness size={21} />
          </div>
          <div>
            <h2
              id="job-description-heading"
              className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            >
              Practice for the actual posting
            </h2>
            <p className="mt-3 max-w-xl text-[15px] leading-7 text-muted">
              Paste the job posting you are targeting, or upload it as a PDF.
              Your interviewer will use it to ask role-specific questions. This
              step is optional.
            </p>
          </div>
        </div>

        {attached ? (
          <div className="mt-7 space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-level-4/40 bg-level-4/10 p-4 text-level-4">
              <FileCheck2 className="mt-0.5 shrink-0" size={20} />
              <div>
                <p className="font-semibold">
                  {jobDescriptionFileName ?? "Job posting attached"}
                </p>
                <p className="text-sm">
                  {jobDescriptionText.trim().length.toLocaleString()} characters
                  ready for this interview.
                </p>
                {readOnDevice && jobDescriptionId && (
                  <p className="text-sm">
                    Large file, so it was read on this device and only its
                    text was saved.
                  </p>
                )}
              </div>
            </div>

            {/* The confirmation panel (issue #56, bullet 2). Every sentence
                here must be true of what actually shipped. */}
            <div
              className="rounded-xl border border-line bg-canvas p-4 text-ink"
              aria-live="polite"
            >
              <div className="flex items-center gap-2 font-semibold text-link">
                <Info size={17} />
                <span>What this posting will and will not do</span>
              </div>
              <ul className="mt-3 space-y-2 text-sm leading-6">
                <li>
                  <span className="font-semibold">It will</span> be given to
                  your interviewer, who grounds the role-specific questions in
                  it and prefers its wording over the role and industry you
                  picked earlier when the two disagree.
                </li>
                <li>
                  <span className="font-semibold">It stays private.</span>{" "}
                  What you upload is stored privately and is never shown to
                  other students.
                </li>
                <li>
                  <span className="font-semibold">It will not</span> be used to
                  score your report. In this version the posting is not sent to
                  the evaluator at all, so your feedback and scores come only
                  from your resume and the conversation.
                </li>
                <li>
                  <span className="font-semibold">If you skip it,</span> the
                  interview simply uses the role and industry you picked
                  earlier, and the interviewer invents no posting details.
                </li>
              </ul>
            </div>

            <Button variant="flat" onPress={clearPosting}>
              Use a different posting
            </Button>
          </div>
        ) : (
          <div className="mt-7 space-y-5">
            <div>
              <Textarea
                label="Paste the job posting"
                labelPlacement="outside"
                minRows={7}
                placeholder="Paste the responsibilities, requirements, and title from the posting…"
                maxLength={MAX_JOB_DESCRIPTION_TEXT_LENGTH}
                value={pasted}
                onValueChange={setPasted}
              />
              <div className="mt-3 flex justify-end">
                <Button
                  color="primary"
                  variant="flat"
                  isDisabled={uploading || !pasted.trim()}
                  onPress={savePasted}
                >
                  Use this posting
                </Button>
              </div>
            </div>

            <div className="flex items-center gap-3 text-sm text-muted">
              <span className="h-px flex-1 bg-line" />
              or upload a PDF
              <span className="h-px flex-1 bg-line" />
            </div>

            <label
              className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition-colors ${uploading ? "border-light-blue bg-canvas" : "border-line hover:border-true-blue hover:bg-canvas"}`}
            >
              {uploading ? (
                <Spinner color="primary" />
              ) : (
                <FileUp className="text-link" size={28} />
              )}
              <span className="mt-3 font-semibold">
                {uploading
                  ? "Reading your PDF…"
                  : "Upload the posting as a PDF"}
              </span>
              <span className="mt-1 text-sm text-muted">
                PDF only · up to 10 MB
              </span>
              <input
                className="sr-only"
                type="file"
                accept={PDF_ACCEPT}
                disabled={uploading}
                onChange={uploadJobDescription}
              />
            </label>

            {/* Issue #127: what happens to the posting, before it's added. */}
            <YourDataNote variant="posting" />
          </div>
        )}

        <div className="mt-8 flex flex-wrap justify-between gap-3 border-t border-line pt-6">
          <Button variant="light" onPress={nav.goBack}>
            Back
          </Button>
          <div className="flex gap-2">
            <Button
              variant="flat"
              onPress={() => {
                clearPosting();
                nav.goNext();
              }}
            >
              Skip for now
            </Button>
            <Button
              color="primary"
              isDisabled={uploading}
              endContent={<ArrowRight size={17} />}
              onPress={() => {
                // The footer is the primary exit path. Promote an unsaved
                // paste so it cannot silently disappear when the user
                // advances without first pressing "Use this posting".
                if (pasted.trim()) {
                  savePasted();
                }
                nav.goNext();
              }}
            >
              Continue
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
