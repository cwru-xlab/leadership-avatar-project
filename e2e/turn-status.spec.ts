import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * #123: the live session names the current turn (connecting / speaking /
 * your turn / recording / submitted / preparing), the mic is the large primary
 * control, and it pulses on the first turn.
 *
 * Live: real HeyGen + OpenAI. Chromium's fake mic plays a tone, so the level
 * bars move and the recording is long enough to transcribe.
 * Run: E2E_BASE_URL=http://localhost:3123 npx playwright test e2e/turn-status.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-11-30/issue-123";

test.use({
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      // A real spoken clip (macOS `say`) so the level bars move and transcription runs.
      `--use-file-for-fake-audio-capture=${path.join(__dirname, "fixtures/answer-speech.wav")}`,
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
});

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const path = `${SHOTS}/${name}.png`;
  await page.screenshot({ path, timeout: 30_000, caret: "hide" });
  console.log(`shot ${path}`);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Click through whatever setup steps the general interview wizard shows. */
async function launchGeneral(page: Page) {
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.locator("main button[aria-pressed]").first().click();
  for (let step = 0; step < 8; step += 1) {
    if (await page.getByTestId("turn-status").isVisible().catch(() => false)) return;
    const cameraOff = page.getByRole("button", { name: /Camera off/ });
    if (await cameraOff.isVisible().catch(() => false)) {
      await cameraOff.click();
      return;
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
}

// Some rooms render a hidden mobile copy of the side panel; target the visible one.
const status = (page: Page) => page.locator('[data-testid="turn-status"]:visible');

test("turn-state strip walks through a live turn", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`[console] ${m.text().slice(0, 200)}`);
  });
  await signIn(page);
  await launchGeneral(page);

  await expect(status(page)).toBeVisible({ timeout: 60_000 });
  if ((await status(page).getAttribute("data-turn-state")) === "connecting") {
    await shot(page, "01-connecting");
  }

  // The interviewer's opening line: "<name> is speaking".
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|preparing/, { timeout: 120_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", "speaking", { timeout: 60_000 });
  await page.waitForTimeout(800);
  await shot(page, "02-speaking");

  // Silence after the question: "Your turn", with the first-turn pulse.
  await expect(status(page)).toHaveAttribute("data-turn-state", "your-turn", { timeout: 120_000 });
  await expect(page.getByTestId("mic-nudge")).toBeVisible();
  await shot(page, "03-your-turn-first-turn-pulse");

  // Recording: level bars visible and the big mic turns green.
  console.log(
    "gUM:",
    await page.evaluate(() =>
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((st) => (st.getTracks().forEach((t) => t.stop()), "ok"))
        .catch((e: Error) => e.name),
    ),
  );
  await page.getByRole("button", { name: "Start recording answer" }).click();
  await page.waitForTimeout(2000);
  console.log("after click:", await status(page).getAttribute("data-turn-state"), JSON.stringify(await page.locator('[role="alert"], [data-slot="base"] [data-slot="title"], li[data-toast]').allInnerTexts()));
  await expect(status(page)).toHaveAttribute("data-turn-state", "recording", { timeout: 15_000 });
  await expect(page.getByTestId("mic-level-bars")).toBeVisible();
  // The fake mic beeps about once a second; grab a few frames so one catches the bars up.
  for (let i = 1; i <= 4; i += 1) {
    await page.waitForTimeout(260);
    await shot(page, `04-recording-level-bars-${i}`);
  }
  // Long enough to include a few beeps, so the clip isn't rejected as silent.
  await page.waitForTimeout(2500);

  // Send: "Answer submitted" while transcribing, then "Preparing the next question".
  // Hold the transcription reply briefly so "Answer submitted" is on screen long enough to capture.
  await page.route("**/api/audio/transcribe", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.getByRole("button", { name: "Stop recording and send answer" }).click();
  const seen = new Set<string>();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const state = (await status(page).getAttribute("data-turn-state")) ?? "";
    if (!seen.has(state) && (state === "submitted" || state === "preparing")) {
      seen.add(state);
      await shot(page, state === "submitted" ? "05-answer-submitted" : "06-preparing-next");
    }
    if (state === "speaking" || state === "your-turn") break;
    await page.waitForTimeout(150);
  }
  console.log(`states seen after send: ${[...seen].join(", ") || "(none)"}`);

  // A fake-mic tone may be rejected as "no speech" — then type a reply to
  // reach "preparing" and the second turn instead.
  if (!seen.has("preparing")) {
    await expect(status(page)).toHaveAttribute("data-turn-state", /your-turn|speaking/, { timeout: 30_000 });
    await page.locator("#interview-answer").fill("I led a team of four through a product relaunch last spring.");
    await page.getByRole("button", { name: "Send answer" }).click();
    await expect(status(page)).toHaveAttribute("data-turn-state", "preparing", { timeout: 15_000 });
    await shot(page, "06-preparing-next");
  }

  // Second turn: no more pulse once the student has answered.
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", "your-turn", { timeout: 120_000 });
  await expect(page.getByTestId("mic-nudge")).toHaveCount(0);
  await shot(page, "07-your-turn-second-no-pulse");

  // Phone width: strip and mic stack without horizontal scroll.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(600);
  const scrolls = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(scrolls).toBe(false);
  await shot(page, "08-mobile-375");
});

test("coding room shows the strip and the big talk control", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/practice/interviews/technical");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("button", { pressed: true }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  for (let step = 0; step < 2; step += 1) {
    await page.getByRole("button", { name: /Skip for now/i }).first().click();
  }
  await page.getByTestId("technical-coding-briefing").getByRole("button", { name: /Continue to camera setup/i }).click();
  await page.getByRole("button", { name: /^Camera off/ }).click();
  await page.getByRole("button", { name: /Begin coding session/i }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 60_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await page.waitForTimeout(800);
  await shot(page, "09-coding-room");
});

test("case study shows the strip over the video", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/practice/case-studies");
  const firstCase = page.getByText("Start", { exact: true }).first();
  await expect(firstCase).toBeVisible({ timeout: 60_000 });
  await firstCase.click();
  // Case landing: "Explore first" (unscored) keeps the test from adding scored attempts.
  await page.getByRole("button", { name: "Explore first" }).click({ timeout: 30_000 });
  // Pick the first person, then switch the conversation to avatar mode.
  await page.getByRole("button", { name: /Graham|Second-shift/ }).first().click();
  await page.getByRole("button", { name: "Avatar", exact: true }).first().click({ timeout: 30_000 });
  await expect(status(page)).toBeVisible({ timeout: 60_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await page.waitForTimeout(800);
  await shot(page, "10-case-study");
});
