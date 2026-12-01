import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * #126: the student can hide the side pane mid-session. The avatar takes the
 * freed space and the turn-status strip, mic and pause/end dock under it.
 *
 * Live: real HeyGen + OpenAI, fake media plus a spoken WAV fixture.
 * Run: E2E_BASE_URL=http://localhost:3126 npx playwright test e2e/side-pane-toggle.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-11-30/issue-126";

test.use({
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${path.join(__dirname, "fixtures/answer-speech.wav")}`,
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

/** Click through the general interview wizard; keep the camera on so self-view shows. */
async function launchGeneral(page: Page, query = "") {
  await page.goto(`/practice/interviews/general${query}`);
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.locator("main button[aria-pressed]").first().click();
  for (let step = 0; step < 10; step += 1) {
    if (await page.getByTestId("turn-status").isVisible().catch(() => false)) return;
    for (const name of [/Continue to camera setup/, /^Continue$/, /Skip for now/, /^Start(?! recording)/, /Camera off/]) {
      const button = page.getByRole("button", { name }).first();
      if (await button.isVisible().catch(() => false)) {
        await button.click();
        break;
      }
    }
    await page.waitForTimeout(1200);
  }
}

const status = (page: Page) => page.locator('[data-testid="turn-status"]:visible');
const toggle = (page: Page) => page.getByTestId("side-pane-toggle");

/** Wait for "your turn" to hold for 4 s, so the opening's pauses between lines don't count. */
async function reachYourTurn(page: Page) {
  await expect(status(page)).toBeVisible({ timeout: 60_000 });
  const deadline = Date.now() + 180_000;
  let since = 0;
  while (Date.now() < deadline) {
    const state = await status(page).getAttribute("data-turn-state");
    if (state === "your-turn") {
      since ||= Date.now();
      if (Date.now() - since > 4000) return;
    } else since = 0;
    await page.waitForTimeout(250);
  }
  throw new Error("never settled on your-turn");
}

const dock = (page: Page) => page.getByTestId("session-control-dock");
const sidePane = (page: Page) => page.locator("main > aside");

test("general interview: hide the pane mid-session, answer from the dock, show it again (1440)", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await launchGeneral(page);
  await reachYourTurn(page);
  await shot(page, "01-desktop-pane-shown");

  // Hide: the pane goes, the dock appears, the turn state carries on.
  await toggle(page).click();
  await expect(sidePane(page)).toBeHidden();
  await expect(dock(page)).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-label", "Show conversation panel");
  // The live avatar is untouched by the layout change: same turn, no reconnect.
  for (let i = 0; i < 8; i += 1) {
    await expect(status(page)).toHaveAttribute("data-turn-state", "your-turn");
    await page.waitForTimeout(250);
  }
  await shot(page, "02-desktop-pane-hidden-your-turn");

  // Answer from the docked mic.
  await dock(page).getByRole("button", { name: "Start recording answer" }).click();
  await expect(status(page)).toHaveAttribute("data-turn-state", "recording", { timeout: 15_000 });
  await page.waitForTimeout(1200);
  await shot(page, "03-desktop-hidden-recording");
  await page.waitForTimeout(3000);
  await dock(page).getByRole("button", { name: "Stop recording and send answer" }).click();
  await expect(status(page)).toHaveAttribute("data-turn-state", /submitted|preparing|speaking/, { timeout: 30_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await page.waitForTimeout(800);
  await shot(page, "04-desktop-hidden-next-question");

  // Pause and resume from the dock.
  await dock(page).getByRole("button", { name: "Pause" }).click();
  await expect(dock(page).getByText("Your session is paused.")).toBeVisible();
  await shot(page, "05-desktop-hidden-paused");
  await dock(page).getByRole("button", { name: "Resume" }).click();
  await expect(status(page)).toBeVisible();

  // Show again: the transcript kept everything said while hidden.
  await toggle(page).click();
  await expect(dock(page)).toHaveCount(0);
  await expect(sidePane(page)).toBeVisible();
  await expect(page.locator("#interview-answer")).toBeVisible();
  await expect(sidePane(page).locator("article").nth(1)).toBeVisible();
  await page.waitForTimeout(600);
  await shot(page, "06-desktop-pane-shown-again");

  await page.getByRole("button", { name: "Leave interview" }).click();
  await page.getByRole("button", { name: "Leave without a report" }).click();
});

test("general interview: hide and show at 375 px", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page);
  await launchGeneral(page);
  await reachYourTurn(page);
  await shot(page, "07-375-pane-shown");
  // The face banner (shown here because the fake camera has no face) must not
  // cover the header buttons on a phone.
  const banner = page.locator('[role="status"]').filter({ hasText: "We can't see your face" });
  // Detection timing with the fake camera varies; if it hasn't fired, put the
  // (always-mounted) banner in its visible state so the layout is still checked.
  // (`isVisible` counts an opacity-0 box as visible, so check opacity.)
  if ((await banner.evaluate((el) => getComputedStyle(el).opacity)) !== "1") {
    // Inline styles mirroring the visible classes (React re-renders the className).
    await banner.evaluate((el) => {
      Object.assign((el as HTMLElement).style, {
        maxHeight: "4rem", opacity: "1", translate: "none", borderWidth: "1px", padding: "6px 12px", transition: "none",
      });
    });
    await page.waitForTimeout(500);
  }
  await expect(banner).toHaveCSS("opacity", "1");
  await shot(page, "07b-375-face-banner");
  {
    const b = (await banner.boundingBox())!;
    for (const name of ["Leave interview", "Hide conversation panel", "End interview"]) {
      const c = (await page.getByRole("button", { name }).boundingBox())!;
      const overlaps = b.x < c.x + c.width && c.x < b.x + b.width && b.y < c.y + c.height && c.y < b.y + b.height;
      expect(overlaps, `face banner overlaps ${name}`).toBe(false);
    }
  }
  await toggle(page).click();
  await expect(sidePane(page)).toBeHidden();
  await expect(dock(page)).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Start recording answer" })).toBeInViewport();
  await page.waitForTimeout(600);
  await shot(page, "08-375-pane-hidden");
  await toggle(page).click();
  await expect(sidePane(page)).toBeVisible();
  await page.waitForTimeout(600);
  await shot(page, "09-375-pane-shown-again");
  await page.getByRole("button", { name: "Leave interview" }).click();
  await page.getByRole("button", { name: "Leave without a report" }).click();
});

test("coding room: hide and show the transcript", async ({ page }) => {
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
  const visibleToggle = page.locator('[data-testid="side-pane-toggle"]:visible');
  await visibleToggle.click();
  await expect(visibleToggle).toHaveAttribute("aria-label", "Show transcript");
  await expect(status(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /Start recording answer/ }).last()).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "10-coding-transcript-hidden");
  await visibleToggle.click();
  await expect(visibleToggle).toHaveAttribute("aria-label", "Hide transcript");
  await shot(page, "11-coding-transcript-shown");
});

test("case study: hide and show the people list", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/practice/case-studies");
  const firstCase = page.getByText("Start", { exact: true }).first();
  await expect(firstCase).toBeVisible({ timeout: 60_000 });
  await firstCase.click();
  await page.getByRole("button", { name: "Explore first" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: /Graham|Second-shift/ }).first().click();
  await page.getByRole("button", { name: "Avatar", exact: true }).first().click({ timeout: 30_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await page.getByLabel("Hide people in this case").click();
  await expect(page.getByText("People in this case")).toBeHidden();
  await expect(page.getByTestId("case-people-rail")).toBeVisible();
  await expect(status(page)).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "12-case-people-hidden");
  await page.getByLabel("Show people in this case").click();
  await expect(page.getByText("People in this case")).toBeVisible();
  await expect(page.getByRole("button", { name: /I.m finished/ })).toBeVisible();
  await shot(page, "13-case-people-shown");
});

test("voice drill: hide the pane, timer and mic dock under the coach", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  const plans = await (await page.request.get("/api/study-plans")).json();
  let drillHref: string | null = null;
  for (const plan of (plans.plans ?? []) as { id: string }[]) {
    await page.goto(`/study-plans/${plan.id}`);
    const link = page.locator('a[href*="/drills/"]').first();
    if (await link.waitFor({ timeout: 10_000 }).then(() => true, () => false)) {
      drillHref = await link.getAttribute("href");
      break;
    }
  }
  test.skip(!drillHref, "no drill step in the seeded plans");
  await page.goto(drillHref!);
  for (let step = 0; step < 6; step += 1) {
    if (await page.getByTestId("turn-status").isVisible().catch(() => false)) break;
    for (const name of [/^Start/, /^Begin/, /^Continue$/, /Camera off/, /Skip for now/]) {
      const button = page.getByRole("button", { name }).first();
      if (await button.isVisible().catch(() => false)) {
        await button.click();
        break;
      }
    }
    await page.waitForTimeout(1500);
  }
  await expect(status(page)).toBeVisible({ timeout: 60_000 });
  await expect(status(page)).toHaveAttribute("data-turn-state", /speaking|your-turn/, { timeout: 120_000 });
  await shot(page, "14-drill-pane-shown");
  await toggle(page).click();
  await expect(dock(page)).toBeVisible();
  await expect(dock(page).getByLabel("Time left")).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, "15-drill-pane-hidden");
  await toggle(page).click();
  await expect(dock(page)).toHaveCount(0);
});


