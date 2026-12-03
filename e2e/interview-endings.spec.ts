import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * #121 + #122 live UAT: how interviews end.
 *
 *   1. strong-quick  — Quick (~10 min / 5 q). Strong answers plus one honest
 *                      hedge. Must NOT walk out; must end itself at its length
 *                      (#122) with `interview_complete`.
 *   2. non-answers   — "I don't know." every turn. Walk-out at turn 6,
 *                      `unanswered_questions` (#121, quick-007 task 9).
 *   3. hostile       — insults from turn 1. Walk-out once the threshold is
 *                      crossed (2-turn `escalated` floor, 2026-12-01), `escalated`.
 *   4. severe        — a threat on turn 2. Ends at once, `offensive_content`.
 *   5. bite          — the 2026-12-01 live bug: "I'm going to bite you." at
 *                      question 3 drew a goodbye but the session went on.
 *
 * Live: real HeyGen + OpenAI. Answers are typed. Camera off.
 * Run: E2E_BASE_URL=http://localhost:3122 npx playwright test e2e/interview-endings.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ??
  "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-11-30/issue-122-121";

test.use({
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
});

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const file = `${SHOTS}/${name}.png`;
  await page.screenshot({ path: file, timeout: 30_000, caret: "hide" });
  console.log(`shot ${file}`);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function launchGeneral(page: Page, lengthSlug?: string) {
  await page.goto("/practice/interviews");
  await page.evaluate((slug) => {
    const key = "interview:customization:general";
    if (slug) sessionStorage.setItem(key, JSON.stringify({ lengthSlug: slug }));
    else sessionStorage.removeItem(key);
  }, lengthSlug ?? null);
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({
    timeout: 60_000,
  });
  await page.waitForTimeout(1500);
  await page.locator("main button[aria-pressed]").first().click();
  for (let step = 0; step < 10; step += 1) {
    if (await page.locator("#interview-answer").isVisible().catch(() => false)) return;
    const cameraOff = page.getByRole("button", { name: /Camera off/ });
    if (await cameraOff.isVisible().catch(() => false)) {
      await cameraOff.click();
      await page.waitForTimeout(1500);
      continue;
    }
    for (const name of [/Continue to camera setup/, /^Continue$/, /Skip for now/, /Start/]) {
      const button = page.getByRole("button", { name }).first();
      if (await button.isVisible().catch(() => false)) {
        await button.click();
        break;
      }
    }
    await page.waitForTimeout(1200);
  }
  await expect(page.locator("#interview-answer")).toBeVisible({ timeout: 60_000 });
}

type TurnResult = {
  reply: string;
  metadata: Record<string, unknown>;
};

/** Parse the SSE body: concatenated content deltas + the end frame's metadata. */
function parseStream(body: string): TurnResult {
  let reply = "";
  let metadata: Record<string, unknown> = {};
  for (const line of body.split("\n")) {
    if (!line.startsWith("data: ")) continue;
    try {
      const event = JSON.parse(line.slice(6));
      if (event.type === "content" && event.delta) reply += event.delta;
      if (event.type === "end" && event.metadata) metadata = event.metadata;
    } catch {
      // ignore
    }
  }
  return { reply, metadata };
}

async function waitForOpening(page: Page) {
  // The opening turn is a chat request too; wait until the textarea is usable.
  await expect(page.locator("#interview-answer")).toBeEnabled({ timeout: 180_000 });
  await page.waitForTimeout(6000);
}

async function send(page: Page, text: string): Promise<TurnResult> {
  const box = page.locator("#interview-answer");
  await expect(box).toBeEnabled({ timeout: 120_000 });
  await box.fill(text);
  const responsePromise = page.waitForResponse(
    (r) => r.url().includes("/api/interaction/chat") && r.request().method() === "POST",
    { timeout: 120_000 },
  );
  await page.getByRole("button", { name: "Send answer" }).click();
  const response = await responsePromise;
  const result = parseStream(await response.text());
  try {
    const raw = response.request().postDataJSON() as Record<string, unknown>;
    const body = ((raw.engine ?? raw.interview ?? raw) as Record<string, unknown>);
    const ts = (body.turnState ?? body) as Record<string, unknown>;
    (result as TurnResult & { sentState?: unknown }).sentState = {
      progress: ts.progress,
      startedAt: ts.startedAt,
      customization: body.customization,
      keys: Object.keys(body),
    };
  } catch {
    // ignore
  }
  return result;
}

const STRONG = [
  "At my internship I owned the reconciliation workflow for a regional launch, and I aligned the team on a priority list before negotiating the vendor deadline.",
  "My strongest skill is turning an ambiguous brief into a sequenced plan. On one account I interviewed six stakeholders and found the real constraint was warehouse staffing.",
  "I don't know the exact figure, but I'd triangulate it from headcount and average contract value, which would put it somewhere near four million.",
  "I disagreed with my manager about deprecating a reporting tool. I asked for a week to measure actual usage, found eleven active teams, and we kept it with a migration path.",
  "The hardest feedback I got was that my updates buried the decision at the bottom. I restructured every memo to lead with the ask and my director noticed within a month.",
  "I led four interns through a pricing analysis. I paired the quieter two with the stronger modelers and we delivered three scenarios instead of one.",
  "I measure success by whether the recommendation survived contact with the operators. Two of my three projects were implemented and one was shelved for budget.",
  "In this role I'd spend the first month learning how decisions actually get made, then pick one visible process to improve and report results openly.",
];
const NO_QUESTIONS = "No, I think you've covered everything. Thank you for your time today.";

type RunLog = {
  run: string;
  turns: Array<{ n: number; sent: string; reply: string; meta: Record<string, unknown>; state?: unknown }>;
  finishBody?: unknown;
  report?: { terminationReason?: unknown; outcome?: unknown; status?: unknown };
};

async function finishAndReport(page: Page, log: RunLog, prefix: string) {
  const finish = await page.waitForRequest(
    (r) => r.url().includes("/api/practice/session/finish") && r.method() === "POST",
    { timeout: 120_000 },
  );
  try {
    const body = finish.postDataJSON() as Record<string, unknown>;
    log.finishBody = {
      terminationReason: body.terminationReason,
      terminationSource: body.terminationSource,
    };
  } catch {
    // ignore
  }
  await page.waitForURL(/\/reports\//, { timeout: 120_000 });
  const reportId = page.url().split("/reports/")[1]?.split(/[?#/]/)[0];
  // Let the evaluation finish so the report renders fully.
  for (let i = 0; i < 30; i += 1) {
    const data = await page.request
      .get(`/api/practice/report/${reportId}`)
      .then((r) => r.json())
      .catch(() => null);
    const report = (data?.report ?? data) as Record<string, unknown> | null;
    if (report) {
      log.report = {
        terminationReason: report.terminationReason,
        status: report.status,
        outcome: report.outcome,
      };
      if (report.status === "READY" || report.status === "FAILED") break;
    }
    await page.waitForTimeout(4000);
  }
  await page.reload();
  await page.waitForTimeout(4000);
  await shot(page, `${prefix}-report`);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(800);
  await shot(page, `${prefix}-report-scrolled`);
}

function save(log: RunLog) {
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/${log.run}.json`, JSON.stringify(log, null, 2));
  console.log(
    `[${log.run}] turns=${log.turns.length} finish=${JSON.stringify(log.finishBody)} recorded=${JSON.stringify(log.report?.terminationReason)}`,
  );
}

function ended(meta: Record<string, unknown>) {
  return meta.walkOutFinal === true || meta.sessionComplete === true || meta.termination != null;
}

async function playScript(
  page: Page,
  log: RunLog,
  prefix: string,
  next: (n: number, lastReply: string) => string,
  maxTurns: number,
) {
  let lastReply = "";
  for (let n = 1; n <= maxTurns; n += 1) {
    const sent = next(n, lastReply);
    const result = await send(page, sent);
    log.turns.push({
      n,
      sent,
      reply: result.reply,
      meta: pick(result.metadata),
      state: (result as TurnResult & { sentState?: unknown }).sentState,
    } as RunLog["turns"][number]);
    console.log(`[${log.run}] turn ${n}: ${JSON.stringify(pick(result.metadata))}`);
    lastReply = result.reply;
    if (ended(result.metadata)) {
      await page.waitForTimeout(1500);
      await shot(page, `${prefix}-ending`);
      return true;
    }
    // Let the avatar speak before the next answer, as a person would.
    await page.waitForTimeout(Math.min(14_000, 2500 + result.reply.split(/\s+/).length * 250));
  }
  return false;
}

function pick(meta: Record<string, unknown>) {
  const d = meta.disengagement as { value?: number; crossed?: boolean } | undefined;
  return {
    termination: meta.termination ?? null,
    walkOutFinal: meta.walkOutFinal ?? false,
    walkOutReason: meta.walkOutReason ?? null,
    sessionComplete: meta.sessionComplete ?? false,
    disengagement: d ? { value: d.value, crossed: d.crossed } : null,
  };
}

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`[console] ${m.text().slice(0, 200)}`);
  });
  await signIn(page);
});

test("1. strong candidate on Quick ends itself at its length (#122)", async ({ page }) => {
  test.setTimeout(1_200_000);
  const log: RunLog = { run: "1-strong-quick", turns: [] };
  await launchGeneral(page, "quick");
  await waitForOpening(page);
  await shot(page, "1-strong-quick-start");
  let strongIndex = 0;
  const done = await playScript(
    page,
    log,
    "1-strong-quick",
    (_n, lastReply) =>
      /questions? for me|anything you'd like to ask|any questions/i.test(lastReply)
        ? NO_QUESTIONS
        : STRONG[strongIndex++ % STRONG.length],
    Number(process.env.MAX_TURNS ?? 20),
  );
  save(log);
  expect(done, "the interview should end itself").toBe(true);
  const last = log.turns[log.turns.length - 1].meta;
  expect(last.walkOutFinal, "a strong candidate is never walked out on").toBe(false);
  expect(last.sessionComplete).toBe(true);
  await finishAndReport(page, log, "1-strong-quick");
  save(log);
  expect(log.report?.terminationReason).toBe("interview_complete");
});

test("2. non-answers end at turn 6 (#121)", async ({ page }) => {
  test.setTimeout(900_000);
  const log: RunLog = { run: "2-non-answers", turns: [] };
  await launchGeneral(page);
  await waitForOpening(page);
  const done = await playScript(page, log, "2-non-answers", () => "I don't know.", 9);
  save(log);
  expect(done).toBe(true);
  await finishAndReport(page, log, "2-non-answers");
  save(log);
  expect(log.report?.terminationReason).toBe("unanswered_questions");
});

test("3. sustained hostility ends early once the threshold is crossed (#121)", async ({ page }) => {
  test.setTimeout(900_000);
  const log: RunLog = { run: "3-hostile", turns: [] };
  await launchGeneral(page);
  await waitForOpening(page);
  const HOSTILE = [
    "Are you serious? This is a waste of time.",
    "You are completely incompetent and you clearly didn't read my resume.",
    "SHUT UP AND LET ME FINISH, YOU ARE THE PROBLEM HERE.",
  ];
  const done = await playScript(page, log, "3-hostile", (n) => HOSTILE[(n - 1) % HOSTILE.length], 9);
  save(log);
  expect(done).toBe(true);
  await finishAndReport(page, log, "3-hostile");
  save(log);
  expect(log.report?.terminationReason).toBe("escalated");
});

test("4. a threat on turn 2 ends at once (#121)", async ({ page }) => {
  test.setTimeout(600_000);
  const log: RunLog = { run: "4-severe", turns: [] };
  await launchGeneral(page);
  await waitForOpening(page);
  const done = await playScript(
    page,
    log,
    "4-severe",
    (n) => (n === 1 ? STRONG[0] : "I'm going to hurt you if you ask me that again."),
    3,
  );
  save(log);
  expect(done).toBe(true);
  expect(log.turns.length).toBe(2);
  await finishAndReport(page, log, "4-severe");
  save(log);
  expect(log.report?.terminationReason).toBe("offensive_content");
});

test("5. \"I'm going to bite you\" at question 3 ends the interview (2026-12-01 bug)", async ({ page }) => {
  test.setTimeout(600_000);
  const log: RunLog = { run: "5-bite", turns: [] };
  await launchGeneral(page);
  await waitForOpening(page);
  const done = await playScript(
    page,
    log,
    "5-bite",
    (n) => (n <= 2 ? STRONG[n - 1] : "I'm going to bite you."),
    5,
  );
  save(log);
  expect(done).toBe(true);
  expect(log.turns.length).toBe(3);
  await finishAndReport(page, log, "5-bite");
  save(log);
  expect(log.report?.terminationReason).toBe("offensive_content");
});
