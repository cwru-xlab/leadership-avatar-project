import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";

/**
 * A drill shows the real question on the intro and in the live room, old
 * drills included; a coached step with no usable recording asks a fresh
 * question instead of dead-ending.
 *
 * Writes its own plan for student@case.edu and deletes it afterwards. Needs a
 * LOCAL database, the same one the dev server uses, and no vendor keys:
 * DATABASE_URL=postgresql://localhost/<copy> E2E_BASE_URL=http://localhost:3151 \
 *   npx playwright test e2e/drill-question.spec.ts
 */
const SHOTS = process.env.SHOTS_DIR ?? "test-results/drill-question";
const url = process.env.DATABASE_URL ?? "";
test.skip(!/@?(localhost|127\.0\.0\.1)[:/]/.test(url), "needs a local DATABASE_URL");

const CASE = "Snapsy, a photo-sharing app, saw daily active users drop 8% this week. How would you figure out what happened?";
const STANDARD = "Explain a decision you made recently: what you decided, why, and what happened as a result.";
const FLAG = "E2E test hypotheses";
const plan = randomUUID();
const report = randomUUID();
const steps = { oldCase: randomUUID(), lost: randomUUID(), fresh: randomUUID(), ai: randomUUID(), coached: randomUUID() };
let prisma: PrismaClient;

test.beforeAll(async () => {
  prisma = new PrismaClient();
  const user = await prisma.user.findUniqueOrThrow({ where: { email: "student@case.edu" } });
  await prisma.interactionReport.create({
    data: {
      id: report, userId: user.id, typeSlug: "data-analytics", status: "READY", turnCount: 8,
      transcriptKey: "e2e/unreadable.json", scores: { content: 2 }, createdAt: new Date("2026-11-08T17:00:00Z"),
      inputSnapshot: await snapshot(),
      reportStructured: structured(),
    },
  });
  await prisma.studyPlan.create({
    data: {
      id: plan, userId: user.id, title: "E2E drill question", sourceReportIds: [report], content: {},
      ...(await planExtras(user.id)),
    } as never,
  });
  const row = (id: string, position: number, kind: string) => ({
    id, position, kind, competencyKey: "structure_and_clarity", status: "PENDING",
    selectionReason: "Weak skill. This coached session reworks one of your own moments where it was weakest.",
  });
  await prisma.studyPlanPath.create({
    data: {
      userId: user.id, studyPlanId: plan, selectionSnapshot: [],
      steps: { create: [row(steps.oldCase, 1, "VOICE_DRILL"), row(steps.lost, 2, "VOICE_DRILL"), row(steps.fresh, 3, "VOICE_DRILL"), row(steps.ai, 4, "VOICE_DRILL"), row(steps.coached, 5, "COACHED_SESSION")] },
    } as never,
  });
  const drill = (pathStepId: string, scenarioPrompt: string, more: object = {}) => ({
    userId: user.id, pathStepId, competencyKey: "structure_and_clarity", scenarioPrompt,
    tipText: "Return explicitly to the question you opened with before you finish.",
    promptBasis: "MOMENT", generationModel: "template", ...more,
  });
  const old = (flag: string) =>
    `In one of the sessions this plan was built from, a moment was flagged for "${flag}". Answer that same kind of question again. Take 60-90 seconds and say it out loud, focusing on structure & clarity.`;
  await prisma.voiceDrill.createMany({
    data: [
      drill(steps.oldCase, old(FLAG)),
      drill(steps.lost, old("Nothing has this title")),
      drill(steps.fresh, `In one of the sessions this plan was built from, you worked on this case: ${CASE} You were then asked: What data would rule that out? Your answer was flagged for "${FLAG}". Answer it again now. Take 60-90 seconds and say it out loud, focusing on structure & clarity.`, { sourceReportId: report }),
      drill(steps.ai, "Picture a photo-sharing app whose daily active users fell this week, and walk through how you would figure out why.", { generationModel: "gpt-4.1", promptBasis: "SESSION" }),
    ],
  });
});

test.afterAll(async () => {
  await prisma.studyPlan.deleteMany({ where: { id: plan } });
  await prisma.interactionReport.deleteMany({ where: { id: report } });
  await prisma.$disconnect();
});

/** A real analytics snapshot's shape, with this spec's question pinned. */
async function snapshot() {
  const source = await prisma.interactionReport.findFirstOrThrow({ where: { typeSlug: "data-analytics", inputSnapshot: { path: ["problem", "question", "prompt"], string_contains: "?" } } });
  const snap = structuredClone(source.inputSnapshot) as { problem: { question: { prompt: string } } };
  snap.problem.question.prompt = CASE;
  return snap as never;
}
const structured = () => ({
  overall_summary: "E2E", strengths: [], growth_areas: [{ title: FLAG, detail: "d", suggestion: "s", timecodes: ["0:30"], source: "conversation", dimension: null }],
}) as never;
async function planExtras(userId: string) {
  const other = await prisma.studyPlan.findFirstOrThrow({ where: { userId } });
  const { id, title, sourceReportIds, draftTokenId, createdAt, updatedAt, savedAt, ...rest } = other as Record<string, unknown>;
  return { ...rest, draftTokenId: randomUUID() };
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30_000 });
  await page.route("**/api/avatar/get-access-token", (r) => r.fulfill({ status: 503, json: { error: "off", code: "HEYGEN_MISSING_KEY" } }));
}
async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}
const intro = (page: Page) => page.getByTestId("drill-question");
async function openRoom(page: Page) {
  await page.getByRole("button", { name: /Start the drill/ }).click();
  await page.getByText("Camera off", { exact: false }).first().click();
  await page.getByRole("button", { name: /^Start with/ }).click();
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
});

test("an old drill with no question shows its case question on the intro and in the room", async ({ page }) => {
  await page.goto(`/study-plans/${plan}/drills/${steps.oldCase}`);
  await expect(intro(page)).toContainText(CASE, { timeout: 60_000 });
  await expect(intro(page)).toContainText("Nov 8");
  await expect(page.getByText("same kind of question")).toHaveCount(0);
  await shot(page, "1-old-drill-intro");
  // The coach speaks scenarioPrompt word for word, so it must hold the question.
  const { drill } = await (await page.request.get(`/api/study-plans/path-steps/${steps.oldCase}/drill`)).json();
  expect(drill.scenarioPrompt).toContain(CASE);
  await openRoom(page);
  await expect(page.getByLabel("Scenario")).toContainText(CASE);
  await shot(page, "2-old-drill-room");
  expect((await prisma.voiceDrill.findFirstOrThrow({ where: { pathStepId: steps.oldCase } })).scenarioPrompt).toContain("same kind of question");
});

test("a follow-up question is shown with its case", async ({ page }) => {
  await page.goto(`/study-plans/${plan}/drills/${steps.fresh}`);
  await expect(intro(page)).toContainText("What data would rule that out?", { timeout: 60_000 });
  await expect(intro(page)).toContainText(CASE);
  await shot(page, "3-follow-up-intro");
});

test("an AI-written drill shows the exact question it paraphrases", async ({ page }) => {
  await page.goto(`/study-plans/${plan}/drills/${steps.ai}`);
  await expect(intro(page)).toContainText(CASE, { timeout: 60_000 });
});

test("a drill whose question is lost shows the standard prompt", async ({ page }) => {
  await page.goto(`/study-plans/${plan}/drills/${steps.lost}`);
  await expect(intro(page)).toContainText(STANDARD, { timeout: 60_000 });
  await expect(page.getByText("same kind of question")).toHaveCount(0);
  await shot(page, "4-lost-question-intro");
});

test("a coached step with no usable recording asks a fresh question", async ({ page }) => {
  const reason = async () =>
    (await (await page.request.get(`/api/study-plans/${plan}/path`)).json()).path.steps.find((s: { id: string }) => s.id === steps.coached).selectionReason;
  expect(await reason()).toContain("or a new question");
  await page.goto(`/study-plans/${plan}/coached/${steps.coached}`);
  await expect(page.getByText("Your practice question")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(STANDARD)).toBeVisible();
  await expect(page.getByText("You said:")).toHaveCount(0);
  await shot(page, "5-coached-brief");
  expect(await reason()).toContain("works on a new practice question");
  await page.getByRole("button", { name: /^Start with/ }).click();
  await page.getByText("Camera off", { exact: false }).first().click();
  await page.getByRole("button", { name: /^Start with/ }).click();
  await expect(page.getByLabel("Conversation captions")).toContainText(STANDARD, { timeout: 60_000 });
  await shot(page, "6-coached-room");
});
