import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Issues #124 (device check before the live session) and #127 (what's saved,
 * before capture and upload).
 *
 * The session-start request is intercepted and aborted, so no report row,
 * avatar or model call is created. Chrome's fake devices give a test-pattern
 * camera and a beeping mic.
 *
 * Run: E2E_BASE_URL=http://localhost:3124 npx playwright test e2e/device-privacy.spec.ts
 */
const SHOTS = "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-11-30/loop-issue-124";

test.use({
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
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled", caret: "hide" });
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** Counts session-start POSTs and aborts them. */
function interceptStart(page: Page) {
  const calls: string[] = [];
  void page.route("**/api/practice/session/start", async (route) => {
    calls.push(route.request().postData() ?? "{}");
    await route.abort();
  });
  return calls;
}

async function toResumeStep(page: Page) {
  await page.goto("/practice/interviews/early-career");
  await page.locator("button[aria-pressed]").first().click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Bring your resume/ })).toBeVisible({ timeout: 45_000 });
}

async function toCameraStep(page: Page) {
  await toResumeStep(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: /Continue to camera setup/ }).click();
  await expect(page.getByRole("heading", { name: /Practice with your camera on/ })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
});

test("#127 resume and posting steps explain what's saved before upload", async ({ page }) => {
  await toResumeStep(page);
  const note = page.getByTestId("your-data-note");
  await expect(note).toContainText("Private to you");
  await note.locator("summary").click();
  await expect(note).toContainText("Processed by AI");
  await expect(note).toContainText("Only you");
  await shot(page, "01-resume-whats-saved");

  await page.getByRole("button", { name: "Skip for now" }).click();
  const postingNote = page.getByTestId("your-data-note");
  await postingNote.locator("summary").click();
  await expect(postingNote).toContainText("role and industry");
  await shot(page, "02-posting-whats-saved");
});

test("#127 camera step: what's saved, before any camera opens", async ({ page }) => {
  await toCameraStep(page);
  const note = page.getByTestId("your-data-note");
  await expect(note).toContainText("Video stays on your device");
  await note.locator("summary").click();
  await expect(note).toContainText("never recorded or uploaded");
  await expect(note).toContainText("transcribed by AI");
  await expect(note).not.toContainText(/openai/i);
  // No camera is live on the choice screen.
  await expect(page.locator("video")).toHaveCount(0);
  await shot(page, "03-camera-choice-whats-saved");
});

test("#124 camera on: self-view + mic meter, nothing starts until Start", async ({ page }) => {
  const calls = interceptStart(page);
  await toCameraStep(page);
  await page.getByRole("button", { name: /Practice with my camera on/ }).click();
  // First-time students meet the analysis consent dialog before any camera.
  const consent = page.getByRole("button", { name: /I understand/ });
  if (await consent.isVisible({ timeout: 3_000 }).catch(() => false)) await consent.click();

  const check = page.getByTestId("device-check");
  await expect(check).toBeVisible({ timeout: 20_000 });
  const video = page.getByTestId("self-view");
  await expect
    .poll(() => video.evaluate((v) => (v as HTMLVideoElement).videoWidth), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await expect(page.getByTestId("mic-status")).toHaveText(/We can hear you/, { timeout: 20_000 });
  await expect(page.getByText("Preview only. Nothing is recorded.")).toBeVisible();
  // No recording indicator and no session start while on the device check.
  await expect(page.getByText(/recording/i).filter({ hasNotText: "Nothing is recorded" })).toHaveCount(0);
  expect(calls).toHaveLength(0);
  await shot(page, "04-device-check-camera-on");

  await page.getByTestId("device-check-start").click();
  await expect.poll(() => calls.length, { timeout: 20_000 }).toBe(1);
  expect(JSON.parse(calls[0]).cameraMode).toBe("ON");
});

test("#124 camera off: mic check only, Back returns to the choice", async ({ page }) => {
  const calls = interceptStart(page);
  await toCameraStep(page);
  await page.getByRole("button", { name: /Camera off/ }).click();
  await expect(page.getByTestId("device-check")).toBeVisible();
  await expect(page.getByTestId("self-view")).toHaveCount(0);
  await expect(page.getByText(/Camera off for this interview/)).toBeVisible();
  await expect(page.getByTestId("mic-status")).toHaveText(/We can hear you/, { timeout: 20_000 });
  expect(calls).toHaveLength(0);
  await shot(page, "05-device-check-camera-off");

  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Practice with your camera on/ })).toBeVisible();
  await page.getByRole("button", { name: /Camera off/ }).click();
  await page.getByTestId("device-check-start").click();
  await expect.poll(() => calls.length, { timeout: 20_000 }).toBe(1);
  expect(JSON.parse(calls[0]).cameraMode).toBe("OFF");
});

test("#124 device check at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await toCameraStep(page);
  await page.getByRole("button", { name: /Camera off/ }).click();
  await expect(page.getByTestId("device-check")).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/06-device-check-phone.png`, fullPage: true });
});
