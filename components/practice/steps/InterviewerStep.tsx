"use client";

/**
 * Interviewer-selection step, ported verbatim from
 * `app/interview/[type]/page.tsx`. Fetches `/api/interview/interviewers`
 * and writes the chosen avatar into setup state owned by the page.
 *
 * Customization lives on its own page before the wizard
 * (`components/interview/InterviewCustomizePage.tsx`); this step does not
 * render it (REQ-69 invisible refactor).
 *
 * FILTERING (this step is shared — interviews, networking, pitches and
 * difficult conversations all mount it, so every caller gets the toolbar).
 * The roster is ~54 faces and was a flat vertical scroll. `InterviewerToolbar`
 * now sits between the heading and the grid; which facets it offers is
 * measured from the fetched catalog by `lib/interview/interviewer-facets.ts`,
 * never hardcoded here.
 *
 * Two promises filtering must not break:
 * - The `suggest`-ed face stays pre-selected, pinned first and tagged
 *   "Suggested" in BOTH sort orders. It is a recommendation, not a sort key.
 * - A filter that hides the currently selected face does NOT change the
 *   selection. The step says so instead (`hiddenSelection` below), because
 *   silently re-picking someone's interviewer is worse than a hidden card.
 *
 * The step's closing action lives in `InterviewerActionDock`, which wraps the
 * grid: the house `border-t` step footer in flow, plus the shared floating pill
 * (`components/shell/FloatingAction`) that stands in for that footer while it
 * is off screen. It replaced a dock that hovered over the cards. Those two
 * header comments keep the geometry reasoning.
 *
 * WHICH OF THE TWO VIEWS OPENS is width-dependent — see `GRID_DEFAULT_QUERY`
 * and the `picked`/`view` pair below.
 */

import type { SetupStepNav } from "@/components/practice/SetupWizard";
import InterviewerActionDock from "@/components/practice/steps/InterviewerActionDock";
import InterviewerRow from "@/components/practice/steps/InterviewerRow";
import InterviewerToolbar from "@/components/practice/steps/InterviewerToolbar";
import {
  availableFacets,
  EMPTY_FILTERS,
  filterInterviewers,
  groupInterviewers,
  interviewerGroupId,
  INTERVIEWER_GROUP_TABS,
  sortInterviewers,
  type InterviewerFilters,
  type SortId,
} from "@/lib/interview/interviewer-facets";
import { useMediaQuery } from "@/lib/use-media-query";
import { Button } from "@heroui/button";
import { Card, CardBody } from "@heroui/card";
import { Spinner } from "@heroui/spinner";
import { Check, CircleAlert, LayoutGrid, Rows3, SearchX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/** Compact rows or the photo grid. See `view` below. */
type InterviewerView = "list" | "grid";

/**
 * Width at which the picker opens on the photo grid rather than compact rows.
 *
 * It is the house shell breakpoint, not a number chosen here: `min-[900px]` is
 * where `app/layout.tsx` flips the frame to a sidebar and `components/auth-navbar.tsx`
 * changes the nav's shape, so it is already this app's line between "a phone or
 * a narrow tablet" and "a desktop window". The picker's own grid uses `sm` and
 * `xl` for its COLUMN count, which is a different question — 900 sits inside
 * the two-column band, so the split here is about how much screen the student
 * has, not about where a column is added.
 */
const GRID_DEFAULT_QUERY = "(min-width: 900px)";

export interface InterviewerOption {
  avatarId: string;
  name: string;
  previewUrl: string | null;
  voice: { id: string; name: string };
  /**
   * Facets joined server-side in `lib/interview/avatar-catalog.ts`. All four
   * are optional on the wire: a facet is absent whenever neither the vendor's
   * preset voice catalog nor the curated faculty map supplied a value, and an
   * absent value means a filter on that facet keeps the option VISIBLE rather
   * than hiding it. Today that is `language` only — every face carries a
   * gender since the faculty's were curated.
   */
  gender?: string;
  language?: string;
  /** True for the account's own avatars — the Weatherhead faculty. */
  faculty?: boolean;
  /** Offered in the picker (faculty + the chosen stock faces); absent = yes. */
  pickable?: boolean;
}

export interface InterviewerStepProps {
  nav: SetupStepNav;
  selectedInterviewerId: string | null;
  onSelect: (interviewer: InterviewerOption) => void;
  /** Step heading; defaults to the interview wording (UAT K-6). */
  heading?: string;
  /** Role line under each avatar's name; defaults to the interview wording. */
  roleLabel?: string;
  /**
   * A suggested face (networking's built-in characters). It is pre-selected
   * when nothing is selected yet, listed first and tagged "Suggested"; the
   * student can still pick any face. Returning undefined keeps the old
   * behaviour: catalog order, first entry pre-selected.
   */
  suggest?: (interviewers: InterviewerOption[]) => InterviewerOption | undefined;
}

export default function InterviewerStep({
  nav,
  selectedInterviewerId,
  onSelect,
  heading = "Choose your interviewer",
  roleLabel = "Hiring manager",
  suggest,
}: InterviewerStepProps) {
  const [allInterviewers, setInterviewers] = useState<InterviewerOption[]>([]);
  const [loadingInterviewers, setLoadingInterviewers] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [filters, setFilters] = useState<InterviewerFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<SortId>("suggested");
  /**
   * WHICH VIEW OPENS, and why it depends on the viewport.
   *
   * The roster is 54 faces, and the two views cost very different amounts of
   * screen: as 240px cards that is ~6.9 screens of scrolling at 1440 and ~24 at
   * 375, against ~3.1 and ~9.3 for rows. Cheap scrolling is not what this step
   * is for — the student is choosing who will interview them, which is a
   * judgement about a face, and a 56px thumbnail is enough to recognise someone
   * you already know and not enough to pick someone you don't. So the grid
   * leads with the photograph wherever there is room for it, and on a phone,
   * where the grid is a single file of cards and 24 screens deep, rows open
   * instead. Either way the other view is one click away in the toolbar.
   *
   * THE EXPLICIT CHOICE WINS. `picked` is null until the student touches the
   * toggle, and non-null forever after, so `view` is derived rather than
   * synced: a resize, a re-render or a filter change cannot walk back over a
   * choice that was made on purpose. Nothing is persisted — this is a default,
   * not a remembered setting.
   *
   * HYDRATION. `useMediaQuery` answers `false` on the server and on the first
   * client render, so both agree on rows and only the following commit reads
   * the real viewport. Nothing flashes in practice: the catalog is still
   * loading at that point, so the first roster the student sees is already in
   * the right view.
   */
  const [picked, setPicked] = useState<InterviewerView | null>(null);
  const wideEnoughForTheGrid = useMediaQuery(GRID_DEFAULT_QUERY);
  const view: InterviewerView = picked ?? (wideEnoughForTheGrid ? "grid" : "list");


  useEffect(() => {
    let isCurrent = true;
    const loadInterviewers = async () => {
      try {
        const response = await fetch("/api/interview/interviewers", {
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as {
          interviewers?: InterviewerOption[];
          error?: string;
        };
        if (!response.ok || !data.interviewers?.length) {
          throw new Error(data.error || "No interviewers are available right now.");
        }
        if (!isCurrent) return;
        setInterviewers(data.interviewers);
        if (!selectedInterviewerId) {
          onSelect(
            suggest?.(data.interviewers) ??
              data.interviewers.find((option) => option.pickable !== false) ??
              data.interviewers[0],
          );
        }
      } catch (error) {
        if (!isCurrent) return;
        setCatalogError(
          error instanceof Error
            ? error.message
            : "No interviewers are available right now.",
        );
      } finally {
        if (isCurrent) setLoadingInterviewers(false);
      }
    };
    void loadInterviewers();
    return () => {
      isCurrent = false;
    };
    // Load once on mount — selection changes must not re-fetch the catalog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The catalog keeps every face the modes cast; the picker offers only the
  // pickable ones (2026-12-01), plus a flow's suggested face and whatever is
  // already selected, so neither silently disappears.
  const suggestedFromAll = suggest?.(allInterviewers);
  const interviewers = useMemo(
    () =>
      allInterviewers.filter(
        (option) =>
          option.pickable !== false ||
          option === suggestedFromAll ||
          option.avatarId === selectedInterviewerId,
      ),
    [allInterviewers, suggestedFromAll, selectedInterviewerId],
  );
  const suggested = suggestedFromAll;
  // Which dropdowns exist at all is a property of the data, recomputed only
  // when the catalog changes (see `availableFacets`: a facet with one distinct
  // value is dropped, which hides the language facet on today's all-English
  // preset voices).
  const facets = useMemo(() => availableFacets(interviewers), [interviewers]);
  // Quick-find tabs (2026-12-01): All / Weatherhead faculty / Men / Women.
  // Search and sort still apply inside the chosen tab; counts follow them.
  const [groupTab, setGroupTab] = useState<(typeof INTERVIEWER_GROUP_TABS)[number]["id"]>("all");
  const searched = useMemo(
    () => sortInterviewers(filterInterviewers(interviewers, filters), sort, suggested),
    [interviewers, filters, sort, suggested],
  );
  const groupCounts = useMemo(() => {
    const counts: Record<string, number> = { all: searched.length };
    for (const option of searched) {
      const id = interviewerGroupId(option);
      counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  }, [searched]);
  const ordered = useMemo(
    () =>
      groupTab === "all"
        ? searched
        : searched.filter((option) => interviewerGroupId(option) === groupTab),
    [searched, groupTab],
  );
  // Sections only in the Suggested order; Name A-Z is one flat alphabet.
  // Mutually exclusive on purpose — an alphabet restarting at every heading is
  // harder to scan than either one alone.
  const sections = useMemo(
    // On a single-group tab the tab already names the group, so no heading.
    () => (sort === "suggested" && groupTab === "all" ? groupInterviewers(ordered, suggested) : null),
    [ordered, sort, suggested, groupTab],
  );

  const selectedInterviewer = interviewers.find(
    (interviewer) => interviewer.avatarId === selectedInterviewerId,
  );
  // A filter must never re-pick someone's interviewer, so the selection stands
  // and the step says the card is out of view instead.
  const hiddenSelection = Boolean(
    selectedInterviewer &&
      !ordered.some((option) => option.avatarId === selectedInterviewer.avatarId),
  );

  /**
   * One picker card. Shared by the grouped and flat views so the card cannot
   * drift between them. Unchanged from the pre-filter grid apart from being
   * lifted out of the map.
   */
  const renderCard = (interviewer: InterviewerOption) => {
    const selected = interviewer.avatarId === selectedInterviewerId;
    // The card's name is a heading one level below whatever is above it: h3 in
    // the flat alphabetical grid, h4 under a section's own h3. Skipping a level
    // would break heading navigation in exactly the view meant to help it.
    const NameTag = sections ? "h4" : "h3";
    return (
      <button
        key={interviewer.avatarId}
        type="button"
        aria-pressed={selected}
        onClick={() => onSelect(interviewer)}
        className={`group relative min-h-60 overflow-hidden rounded-xl border text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-true-blue ${selected ? "border-true-blue bg-light-blue/22" : "border-line bg-white hover:border-true-blue/50 hover:shadow-md"}`}
      >
        {interviewer.previewUrl ? (
          <img
            src={interviewer.previewUrl}
            alt=""
            className="absolute inset-0 z-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="absolute inset-0 z-0 bg-cwru-blue" />
        )}
        {/* The fade has to carry text over any photo: solid ink under the
            name block, easing out by mid-card. */}
        <div className="absolute inset-0 z-10 bg-gradient-to-t from-ink from-15% via-ink/65 via-45% to-transparent to-75%" />
        <div className="absolute inset-x-0 bottom-0 z-20 p-5 text-white">
          <div className="mb-3 flex justify-between gap-2">
            {/* NO voice pill. It used to sit above the name and, now that the
                name is derived from the voice name, would restate it
                verbatim — the "James / James (Friendly)" double listing this
                card was asked to drop. The voice is still named in the step's
                intro line, once, for the whole roster. */}
            {interviewer === suggested && (
              <span className="mr-auto rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-cwru-blue">
                Suggested
              </span>
            )}
            {selected && (
              <span className="grid h-6 w-6 place-items-center rounded-full bg-true-blue text-white ring-2 ring-white">
                <Check size={15} strokeWidth={3} />
              </span>
            )}
          </div>
          <NameTag className="font-display font-medium text-2xl">
            {interviewer.name}
          </NameTag>
          <p className="mt-1 text-sm text-white/90">{roleLabel} · Live session</p>
        </div>
      </button>
    );
  };

  /**
   * One interviewer in whichever view is active. Both branches take the same
   * selection and heading-level rules, so a face cannot behave differently
   * depending on how the student is looking at it.
   */
  const renderOption = (interviewer: InterviewerOption) =>
    view === "list" ? (
      <InterviewerRow
        key={interviewer.avatarId}
        interviewer={interviewer}
        nameTag={sections ? "h4" : "h3"}
        selected={interviewer.avatarId === selectedInterviewerId}
        suggested={interviewer === suggested}
        onSelect={() => onSelect(interviewer)}
      />
    ) : (
      renderCard(interviewer)
    );

  /** The grid classes for the active view: rows pack three to a line. */
  const gridClass =
    view === "list"
      ? "grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
      : "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";

  return (
    <section aria-labelledby="interviewer-heading">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            id="interviewer-heading"
            className="mt-1 font-display font-medium text-3xl tracking-[-0.03em]"
          >
            {heading}
          </h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-muted">
          Each interviewer uses a compatible voice profile, so the session
          starts without a configuration step.
        </p>
      </div>

      {loadingInterviewers ? (
        <div className="grid min-h-64 place-items-center rounded-xl border border-line bg-white">
          <Spinner color="primary" />
        </div>
      ) : catalogError ? (
        <Card className="border border-copper/40 bg-copper/[0.06] shadow-none">
          <CardBody className="gap-3 p-6 text-copper-deep">
            <CircleAlert size={22} />
            <p>{catalogError}</p>
            <Button size="sm" variant="flat" onPress={() => window.location.reload()}>
              Try again
            </Button>
          </CardBody>
        </Card>
      ) : (
        <InterviewerActionDock
          continueDisabled={!selectedInterviewer}
          pillSummary={
            selectedInterviewer ? (
              <>
                Selected{" "}
                <span className="font-semibold text-white">{selectedInterviewer.name}</span>
              </>
            ) : (
              "Choose an interviewer to continue"
            )
          }
          summary={
            selectedInterviewer ? (
              <>
                Selected{" "}
                <span className="font-semibold text-ink">
                  {selectedInterviewer.name}
                </span>
              </>
            ) : (
              `${interviewers.length} interviewers — choose one to continue`
            )
          }
          onContinue={nav.goNext}
        >
          <div className="mb-5 flex flex-col gap-3">
            <InterviewerToolbar
              facets={facets}
              filters={filters}
              resultCount={ordered.length}
              sort={sort}
              totalCount={interviewers.length}
              view={view}
              onFiltersChange={setFilters}
              onSortChange={setSort}
              onViewChange={setPicked}
            />
            <div
              aria-label="Show interviewers"
              className="flex flex-wrap gap-x-7 border-b border-line"
              role="tablist"
            >
              {INTERVIEWER_GROUP_TABS.map((tab) => (
                <button
                  key={tab.id}
                  aria-selected={groupTab === tab.id}
                  className={`la-tab -mb-px min-h-11 border-b-2 text-[15px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-true-blue ${
                    groupTab === tab.id
                      ? "font-semibold text-cwru-blue"
                      : "border-transparent font-medium text-muted hover:text-ink"
                  }`}
                  role="tab"
                  type="button"
                  onClick={() => setGroupTab(tab.id)}
                >
                  {tab.label} <span className="font-normal text-muted">{groupCounts[tab.id] ?? 0}</span>
                </button>
              ))}
            </div>
            {hiddenSelection && selectedInterviewer && (
              <p className="text-[13px] leading-5 text-muted">
                <span className="font-semibold text-ink">
                  {selectedInterviewer.name}
                </span>
                {" is still your interviewer — the current filters just hide "}
                {"that card."}
              </p>
            )}
          </div>

          {ordered.length === 0 ? (
            // Compact and left-aligned, not a tall centred hero: the page
            // already carries the pace panel below, so a 260px empty state
            // wastes the screen the student needs for the filters above it.
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-white p-5">
              <SearchX aria-hidden className="shrink-0 text-muted" size={20} />
              <div className="min-w-48 flex-1">
                <p className="text-[15px] font-semibold text-ink">
                  No interviewer matches those filters
                </p>
                <p className="mt-0.5 text-sm leading-6 text-muted">
                  Clear them to see all {interviewers.length} faces again.
                </p>
              </div>
              <Button
                className="h-11 font-semibold"
                color="primary"
                variant="bordered"
                onPress={() => setFilters(EMPTY_FILTERS)}
              >
                Clear filters
              </Button>
            </div>
          ) : (
            // Sections in the Suggested order, one flat grid in Name A-Z.
            // `renderCard` is shared by both so the card never drifts between
            // the two views.
            sections ? (
              <div className="flex flex-col gap-8">
                {sections.map((section) => (
                  <section key={section.id} aria-labelledby={`interviewer-group-${section.id}`}>
                    <div className="mb-3 flex items-baseline gap-2">
                      {/* A real h3 under the step's h2, so a screen-reader user
                          can jump between sections rather than walking 54
                          buttons. */}
                      <h3
                        className="text-[13px] font-semibold text-ink"
                        id={`interviewer-group-${section.id}`}
                      >
                        {section.label}
                      </h3>
                      <span className="text-[13px] text-muted">{section.members.length}</span>
                    </div>
                    <div className={gridClass}>
                      {section.members.map(renderOption)}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className={gridClass}>
                {ordered.map(renderOption)}
              </div>
            )
          )}
        </InterviewerActionDock>
      )}
    </section>
  );
}
