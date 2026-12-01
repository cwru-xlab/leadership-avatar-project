"use client";

/**
 * Networking person-choice step: built-in character grid OR bring-someone-in
 * (paste / write / generate-then-edit) with server-served attestation.
 *
 * Decision 8 scoping: attestation is shown on the bring-in branch only.
 * Built-in characters are fictional code records — no attestation applies.
 *
 * The disabled "Use this person" button is a courtesy. The real gate is
 * consumeAttestation server-side (16-05); do not "simplify" by trusting
 * the client checkbox alone.
 *
 * Ephemeral: paste, hint, and generated description live only in React state
 * for the life of this step — never browser storage, URL params, or analytics.
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";

import { Button } from "@heroui/button";
import { Card, CardBody } from "@heroui/card";
import { Checkbox } from "@heroui/checkbox";
import { Chip } from "@heroui/chip";
import { Input } from "@heroui/input";
import { Spinner } from "@heroui/spinner";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Sparkles,
  UserPlus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  distillWithAttestation,
  fetchAttestationWording,
  generateDescription,
  isWizardClientError,
  listSavedPersonas,
  recordAttestationTick,
  saveBroughtInPersona,
  type PersonaSource,
  type SavedPersonaListItem,
} from "@/lib/networking/wizard-client";
import { MAX_HINT_LENGTH } from "@/lib/networking/person-generation";
import { MAX_DISPLAY_NAME_LENGTH, MAX_PROFILE_TEXT_LENGTH } from "@/lib/interview/persona-distill";
import PasteField from "@/components/practice/steps/PasteField";
import {
  listNetworkingCharacters,
  NETWORKING_CHARACTER_GROUPS,
  type NetworkingCharacterGroup,
} from "@/lib/networking/characters";

type Branch = "character" | "bring-in" | null;
type InputMode = "pasted" | "written" | "generated";

export interface NetworkingPersonStepProps {
  nav: SetupStepNav;
  characterId: string | null;
  instanceId: string | null;
  onChange: (next: {
    characterId: string | null;
    instanceId: string | null;
    /** Present after distill/save or saved-persona select — seeds live chat. */
    broughtInLive?: { persona: string; displayName: string } | null;
  }) => void;
}

const CHARACTERS = listNetworkingCharacters();

type GroupFilter = NetworkingCharacterGroup | "all";

const GROUP_FILTERS: { id: GroupFilter; label: string }[] = [
  { id: "all", label: "All" },
  ...NETWORKING_CHARACTER_GROUPS,
];

export default function NetworkingPersonStep({
  nav,
  characterId,
  instanceId,
  onChange,
}: NetworkingPersonStepProps) {
  const [branch, setBranch] = useState<Branch>(
    characterId ? "character" : instanceId ? "bring-in" : null,
  );
  const [inputMode, setInputMode] = useState<InputMode>("pasted");
  // ONE shared description field across Paste / Write / Generate modes.
  // The field's CURRENT VALUE is what gets distilled — never a separate
  // "original generated" string held aside (16-CONTEXT.md decision 2).
  const [description, setDescription] = useState("");
  const [hint, setHint] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [generating, setGenerating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [distilledPreview, setDistilledPreview] = useState<string | null>(null);

  const [attestationWording, setAttestationWording] = useState<string | null>(
    null,
  );
  const [wordingVersion, setWordingVersion] = useState<string | null>(null);
  const [wordingLoading, setWordingLoading] = useState(true);
  const [wordingError, setWordingError] = useState<string | null>(null);
  const [attested, setAttested] = useState(false);

  const [savedPersonas, setSavedPersonas] = useState<SavedPersonaListItem[]>(
    [],
  );
  const [savedLoading, setSavedLoading] = useState(true);
  const [savedError, setSavedError] = useState<string | null>(null);
  // Bumped when the bring-in branch opens so the mount-style fetch re-runs.
  const [bringInEpoch, setBringInEpoch] = useState(0);

  // Browse aid only: the selected character stays selected when filtered out.
  const [groupFilter, setGroupFilter] = useState<GroupFilter>("all");
  const visibleCharacters =
    groupFilter === "all"
      ? CHARACTERS
      : CHARACTERS.filter((c) => c.group === groupFilter);
  const canAdvance = Boolean(characterId || instanceId);

  const loadWording = useCallback(async () => {
    setWordingLoading(true);
    setWordingError(null);
    const result = await fetchAttestationWording();

    setWordingLoading(false);
    if (isWizardClientError(result)) {
      setAttestationWording(null);
      setWordingVersion(null);
      setWordingError(result.message);

      return;
    }
    setAttestationWording(result.wording);
    setWordingVersion(result.wordingVersion);
  }, []);

  const loadSaved = useCallback(async () => {
    setSavedLoading(true);
    setSavedError(null);
    const result = await listSavedPersonas();

    setSavedLoading(false);
    if (isWizardClientError(result)) {
      setSavedPersonas([]);
      setSavedError(result.message);

      return;
    }
    setSavedPersonas(result);
  }, []);

  // Match InterviewerStep: async fetch on mount / epoch, setState only after await.
  useEffect(() => {
    if (branch !== "bring-in") return;

    let isCurrent = true;

    const load = async () => {
      const [wordingResult, savedResult] = await Promise.all([
        fetchAttestationWording(),
        listSavedPersonas(),
      ]);

      if (!isCurrent) return;

      if (isWizardClientError(wordingResult)) {
        setAttestationWording(null);
        setWordingVersion(null);
        setWordingError(wordingResult.message);
      } else {
        setAttestationWording(wordingResult.wording);
        setWordingVersion(wordingResult.wordingVersion);
        setWordingError(null);
      }
      setWordingLoading(false);

      if (isWizardClientError(savedResult)) {
        setSavedPersonas([]);
        setSavedError(savedResult.message);
      } else {
        setSavedPersonas(savedResult);
        setSavedError(null);
      }
      setSavedLoading(false);
    };

    void load();

    return () => {
      isCurrent = false;
    };
  }, [branch, bringInEpoch]);

  const selectBranch = (next: Branch) => {
    setBranch(next);
    setActionError(null);
    setDistilledPreview(null);
    if (next === "character") {
      // Switching to character clears any brought-in instance.
      if (instanceId) onChange({ characterId: null, instanceId: null });
    } else if (next === "bring-in") {
      // Switching to bring-in clears any character selection.
      if (characterId) onChange({ characterId: null, instanceId: null });
      setWordingLoading(true);
      setSavedLoading(true);
      setBringInEpoch((n) => n + 1);
    }
  };

  const selectCharacter = (id: string) => {
    // No attestation on this branch — characters are fictional (decision 8).
    onChange({ characterId: id, instanceId: null });
    setDistilledPreview(null);
    setActionError(null);
  };

  const selectSavedPersona = (personaId: string) => {
    // Already attested at save time — relaunch without re-pasting (decision 7).
    // List DTO omits persona text — page fetches GET /persona/:id for live chat.
    onChange({
      characterId: null,
      instanceId: personaId,
      broughtInLive: null,
    });
    setDistilledPreview(null);
    setActionError(null);
  };

  const handleGenerate = async () => {
    if (!hint.trim() || generating) return;
    setGenerating(true);
    setActionError(null);
    const result = await generateDescription(hint.trim());

    setGenerating(false);
    if (isWizardClientError(result)) {
      setActionError(result.message);

      return;
    }
    // Drop into the SAME editable field — edits here are what distill sees.
    setDescription(result.description);
  };

  const handleStaleWording = async (message: string) => {
    setAttested(false);
    setActionError(message);
    await loadWording();
  };

  const handleUsePerson = async () => {
    if (!description.trim() || !attested || !wordingVersion || submitting) {
      return;
    }

    setSubmitting(true);
    setActionError(null);

    // ORDER: tick → distill (spends tick) → save (requires spent tick).
    const tick = await recordAttestationTick(wordingVersion);

    if (isWizardClientError(tick)) {
      setSubmitting(false);
      setActionError(tick.message);

      return;
    }
    if ("staleWording" in tick) {
      setSubmitting(false);
      await handleStaleWording(
        "The agreement was updated. Please read it again and tick the box.",
      );

      return;
    }

    const attestationId = tick.attestationId;
    // Distill the TEXTAREA'S CURRENT VALUE — not a separate generated original.
    const distilled = await distillWithAttestation({
      profileText: description,
      attestationId,
    });

    if (isWizardClientError(distilled)) {
      setSubmitting(false);
      setActionError(distilled.message);
      setAttested(false);

      return;
    }

    if (!distilled.ok) {
      setSubmitting(false);
      if (distilled.reason === "stale-wording") {
        await handleStaleWording(
          "The agreement was updated. Please read it again and tick the box.",
        );

        return;
      }
      if (distilled.reason === "expired") {
        setAttested(false);
        setActionError("Your agreement expired. Please tick the box again.");

        return;
      }
      setAttested(false);
      setActionError(distilled.message || "Please try again.");

      return;
    }

    const nameToSave =
      displayName.trim() ||
      distilled.displayName.trim() ||
      "Networking contact";
    const source: PersonaSource = inputMode;

    const saved = await saveBroughtInPersona({
      persona: distilled.persona,
      displayName: nameToSave.slice(0, MAX_DISPLAY_NAME_LENGTH),
      source,
      attestationId: distilled.attestationId,
    });

    setSubmitting(false);

    if (isWizardClientError(saved)) {
      setActionError(saved.message);
      setAttested(false);

      return;
    }

    setDisplayName(nameToSave.slice(0, MAX_DISPLAY_NAME_LENGTH));
    setDistilledPreview(distilled.persona);
    onChange({
      characterId: null,
      instanceId: saved.personaId,
      broughtInLive: {
        persona: distilled.persona,
        displayName: nameToSave.slice(0, MAX_DISPLAY_NAME_LENGTH),
      },
    });
    void loadSaved();
  };

  const placeholderForMode =
    inputMode === "pasted"
      ? "Paste a LinkedIn About section or similar public profile text…"
      : inputMode === "written"
        ? "Describe the person in your own words — role, background, how they tend to talk…"
        : "Edit the generated description before continuing…";

  const useDisabled =
    !description.trim() ||
    !attested ||
    !wordingVersion ||
    submitting ||
    wordingLoading;

  return (
    <section aria-labelledby="networking-person-heading">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
            id="networking-person-heading"
          >
            Who are you meeting?
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-muted">
          Pick a built-in character, or bring in someone real. You choose the
          face and voice on the next steps.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <button
          aria-pressed={branch === "character"}
          className={`rounded-xl border p-6 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-true-blue ${
            branch === "character"
              ? "border-true-blue bg-light-blue/22"
              : "border-line bg-white hover:border-true-blue/50 hover:shadow-md"
          }`}
          type="button"
          onClick={() => selectBranch("character")}
        >
          <h3 className="flex items-center gap-3 font-display text-2xl font-medium text-cwru-blue">
            <Users aria-hidden className="la-card-icon shrink-0" size={24} strokeWidth={1.75} />
            Pick someone to practice with
          </h3>
          <p className="mt-2 text-sm leading-6 text-muted">
            {CHARACTERS.length} fictional people across business, health care,
            engineering, and public service.
          </p>
        </button>

        <button
          aria-pressed={branch === "bring-in"}
          className={`rounded-xl border p-6 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-true-blue ${
            branch === "bring-in"
              ? "border-true-blue bg-light-blue/22"
              : "border-line bg-white hover:border-true-blue/50 hover:shadow-md"
          }`}
          type="button"
          onClick={() => selectBranch("bring-in")}
        >
          <h3 className="flex items-center gap-3 font-display text-2xl font-medium text-cwru-blue">
            <UserPlus aria-hidden className="la-card-icon shrink-0" size={24} strokeWidth={1.75} />
            Bring in someone real
          </h3>
          <p className="mt-2 text-sm leading-6 text-muted">
            Paste, write, or generate a description — then confirm the
            agreement.
          </p>
        </button>
      </div>

      {branch === "character" && (
        <div className="mt-8">
          {/*
            No attestation on this branch. NETWORKING_CHARACTERS are fictional
            code records (16-CONTEXT.md decision 8). Attestation is for
            third-party paste on the bring-in path only.
          */}
          <div
            aria-label="Filter by field"
            className="mb-5 flex flex-wrap gap-2"
            role="radiogroup"
          >
            {GROUP_FILTERS.map((option) => (
              <button
                key={option.id}
                aria-checked={groupFilter === option.id}
                className={`min-h-11 rounded-full border px-4 py-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-true-blue ${
                  groupFilter === option.id
                    ? "border-true-blue bg-light-blue/22 font-medium text-ink"
                    : "border-line bg-white text-muted hover:border-true-blue/50"
                }`}
                role="radio"
                type="button"
                onClick={() => setGroupFilter(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visibleCharacters.map((character) => {
              const selected = character.id === characterId;

              return (
                <button
                  key={character.id}
                  aria-pressed={selected}
                  className={`relative min-h-48 rounded-xl border p-5 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-true-blue ${
                    selected
                      ? "border-true-blue bg-light-blue/22"
                      : "border-line bg-white hover:border-true-blue/50 hover:shadow-md"
                  }`}
                  type="button"
                  onClick={() => selectCharacter(character.id)}
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-2">
                      <Chip size="sm" variant="flat">
                        {character.seniority}
                      </Chip>
                      <Chip size="sm" variant="flat">
                        {character.field}
                      </Chip>
                    </div>
                    {selected && (
                      <span className="grid h-6 w-6 place-items-center rounded-full bg-level-4 text-ink">
                        <Check size={15} />
                      </span>
                    )}
                  </div>
                  <h3 className="font-display font-medium text-2xl">
                    {character.displayName}
                  </h3>
                  <p className="mt-1 text-sm font-medium text-link">
                    {character.headline}
                  </p>
                  <p className="mt-3 text-sm leading-6 text-muted">
                    {character.blurb}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {branch === "bring-in" && (
        <div className="mt-8 space-y-6">
          <div className="rounded-xl border border-line bg-white p-5 sm:p-6">
            <h3 className="font-display font-medium text-xl">Saved people</h3>
            <p className="mt-1 text-sm text-muted">
              Relaunch without re-pasting. No share or publish options — these
              stay yours.
            </p>
            {savedLoading ? (
              <div className="mt-4 grid min-h-20 place-items-center">
                <Spinner color="primary" size="sm" />
              </div>
            ) : savedError ? (
              <Card className="mt-4 border border-copper/40 bg-copper/[0.06] shadow-none">
                <CardBody className="gap-2 p-4 text-copper-deep">
                  <p className="text-sm">{savedError}</p>
                  <Button
                    size="sm"
                    variant="flat"
                    onPress={() => void loadSaved()}
                  >
                    Try again
                  </Button>
                </CardBody>
              </Card>
            ) : savedPersonas.length === 0 ? (
              <p className="mt-4 text-sm text-muted">
                No saved people yet. Bring someone in below.
              </p>
            ) : (
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {savedPersonas.map((persona) => {
                  const selected = persona.personaId === instanceId;

                  return (
                    <li key={persona.personaId}>
                      <button
                        aria-pressed={selected}
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-true-blue ${
                          selected
                            ? "border-true-blue bg-light-blue/22"
                            : "border-line bg-canvas hover:border-true-blue/50"
                        }`}
                        type="button"
                        onClick={() => selectSavedPersona(persona.personaId)}
                      >
                        <div>
                          <p className="font-medium text-ink">
                            {persona.displayName}
                          </p>
                          <p className="text-xs text-muted">
                            {persona.source} ·{" "}
                            {new Date(persona.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        {selected && (
                          <Check
                            className="shrink-0 text-link"
                            size={18}
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-line bg-white p-5 sm:p-6">
            <div
              aria-label="How to describe this person"
              className="inline-flex rounded-xl border border-line bg-canvas p-1"
              role="tablist"
            >
              {(
                [
                  ["pasted", "Paste"],
                  ["written", "Write"],
                  ["generated", "Generate"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  aria-selected={inputMode === mode}
                  className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-true-blue ${
                    inputMode === mode
                      ? "bg-white text-link shadow-sm"
                      : "text-muted hover:text-ink"
                  }`}
                  role="tab"
                  type="button"
                  onClick={() => {
                    setInputMode(mode);
                    setActionError(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {inputMode === "generated" && (
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
                <Input
                  className="flex-1"
                  classNames={{
                    inputWrapper:
                      "border border-line bg-canvas shadow-none",
                  }}
                  label="Hint"
                  labelPlacement="outside"
                  maxLength={MAX_HINT_LENGTH}
                  placeholder="e.g. nurse practitioner at a rural clinic"
                  value={hint}
                  onValueChange={setHint}
                />
                <Button
                  color="primary"
                  isDisabled={!hint.trim() || generating}
                  isLoading={generating}
                  startContent={
                    !generating ? <Sparkles size={16} /> : undefined
                  }
                  variant="flat"
                  onPress={() => void handleGenerate()}
                >
                  Generate
                </Button>
              </div>
            )}

            <div className="mt-5">
              {/* #119: shared field. No live preview here: "Use this person"
                  distills the persona only after the consent box below. */}
              <PasteField
                label="Person description"
                hideLabel
                placeholder={placeholderForMode}
                maxLength={MAX_PROFILE_TEXT_LENGTH}
                minRows={5}
                maxRows={12}
                value={description}
                onValueChange={setDescription}
                testId="networking-person-field"
              />
            </div>

            <div className="mt-4">
              <Input
                classNames={{
                  inputWrapper:
                    "bg-white border-1 border-ink/30 shadow-none data-[hover=true]:border-ink/45 group-data-[focus=true]:border-true-blue group-data-[focus=true]:ring-[3px] group-data-[focus=true]:ring-true-blue/20",
                  label: "text-[13px] font-semibold text-ink",
                }}
                variant="bordered"
                radius="sm"
                label="Display name"
                labelPlacement="outside"
                maxLength={MAX_DISPLAY_NAME_LENGTH}
                placeholder="Filled from distillation — editable"
                value={displayName}
                onValueChange={setDisplayName}
              />
            </div>

            <div className="mt-5 rounded-xl border border-line bg-canvas p-4">
              {wordingLoading ? (
                <div className="grid min-h-16 place-items-center">
                  <Spinner color="primary" size="sm" />
                </div>
              ) : wordingError || !attestationWording ? (
                <div className="space-y-2 text-sm text-copper-deep">
                  <p className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 shrink-0" size={18} />
                    {wordingError || "Unable to load the agreement."}
                  </p>
                  <Button
                    size="sm"
                    variant="flat"
                    onPress={() => void loadWording()}
                  >
                    Retry
                  </Button>
                </div>
              ) : (
                <Checkbox
                  classNames={{ label: "text-sm leading-6 text-ink" }}
                  isSelected={attested}
                  onValueChange={setAttested}
                >
                  {attestationWording}
                </Checkbox>
              )}
            </div>

            {actionError && (
              <p className="mt-3 text-sm text-copper-deep" role="alert">
                {actionError}
              </p>
            )}

            {distilledPreview && (
              <div className="mt-4 rounded-xl border border-level-4/40 bg-level-4/8 p-4">
                <p className="text-xs font-semibold text-level-4">
                  What the avatar will be given
                </p>
                <p className="mt-2 text-sm leading-6 text-ink">
                  {distilledPreview}
                </p>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <Button
                color="primary"
                isDisabled={useDisabled}
                isLoading={submitting}
                onPress={() => void handleUsePerson()}
              >
                Use this person
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="mt-7 flex justify-end gap-3">
        {nav.stepNumber > 1 && (
          <Button variant="flat" onPress={nav.goBack}>
            Back
          </Button>
        )}
        <Button
          color="primary"
          endContent={<ArrowRight size={17} />}
          isDisabled={!canAdvance}
          size="lg"
          onPress={nav.goNext}
        >
          Continue
        </Button>
      </div>
    </section>
  );
}
