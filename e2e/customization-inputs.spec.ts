import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * #119: the shared customization input (PasteField). Live: the AI preview
 * calls OpenAI. Checks the accessible names, the preview, the hidden-field
 * note, the paste cut-off warning, and that "Use this posting" is gone; then
 * captures screenshots for review.
 * Run: E2E_BASE_URL=http://localhost:3119 npx playwright test e2e/customization-inputs.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-12-01/issue-119-after";

test.use({ viewport: { width: 1512, height: 945 } });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function shot(target: Locator, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await target.scrollIntoViewIfNeeded();
  await target.page().waitForTimeout(300);
  await target.screenshot({ path: `${SHOTS}/${name}.png` });
  console.log(`shot ${SHOTS}/${name}.png`);
}

const card = (field: Locator) =>
  field.locator("xpath=ancestor::*[contains(@class,'rounded-xl') or self::details or self::section][1]");

const POSTING = `Associate Product Manager, Payments (Cleveland, OH)
About the role: You will own the roadmap for our merchant onboarding flow, partner with engineering and design, and run weekly experiments.
Responsibilities: define requirements with stakeholders; analyze funnel data in SQL; write clear specs; present results to leadership.
Requirements: 1–3 years in product, analytics or consulting; comfort with SQL and A/B testing; strong written communication.`;

const INTERVIEWER = `Priya Raman — Director of Product at a fintech company. 12 years in payments, previously at a large bank. Known for direct, data-heavy questions and probing how candidates prioritize under constraints.`;

async function pasteInto(page: Page, box: Locator, text: string) {
  await box.click();
  await page.evaluate(async (t) => {
    const el = document.activeElement as HTMLTextAreaElement;
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  await box.fill(text);
}

test("real interviewer + job posting: one style, live preview, no extra save button", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page);
  await page.goto("/practice/interviews/customize/general");
  await page.getByText("Model a real interviewer").click();
  const persona = page.getByRole("textbox", { name: "Description of who is interviewing you" });
  await expect(persona).toBeVisible({ timeout: 60_000 });
  await persona.fill(INTERVIEWER);
  await shot(card(persona), "01-interviewer-filled");

  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1200);
  await page.locator("main button[aria-pressed]").first().click();
  const posting = page.getByRole("textbox", { name: "Paste the job posting" });
  for (let i = 0; i < 6 && !(await posting.isVisible().catch(() => false)); i += 1) {
    for (const name of [/^Continue$/, /Skip for now/]) {
      const b = page.getByRole("button", { name }).first();
      if (await b.isVisible().catch(() => false)) { await b.click(); break; }
    }
    await page.waitForTimeout(900);
  }
  await expect(posting).toBeVisible();
  await expect(page.getByRole("button", { name: "Use this posting" })).toHaveCount(0);
  await shot(card(posting), "02-job-posting-empty");
  await posting.fill(POSTING);
  const preview = page.getByTestId("influence-preview");
  await expect(preview).toContainText("Your interviewer will draw role questions from", { timeout: 30_000 });
  await expect(preview.locator("li").first()).toBeVisible({ timeout: 30_000 });
  console.log("job-posting chips:", await preview.locator("li").allInnerTexts());
  await shot(card(posting), "03-job-posting-preview");

  // Continue keeps the paste; Back shows it again, still editable.
  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(page.getByRole("textbox", { name: "Paste the job posting" })).toHaveValue(POSTING.trim());
});

test("pitch subject: preview and the paste cut-off warning", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.goto("/practice/pitches/elevator");
  const subject = page.getByRole("textbox", { name: "What you are pitching" });
  await expect(subject).toBeVisible({ timeout: 60_000 });
  await subject.fill("A last-mile routing tool for mid-size logistics fleets that cuts failed deliveries");
  await expect(page.getByTestId("influence-preview").locator("li").first()).toBeVisible({ timeout: 30_000 });
  await shot(card(subject), "04-pitch-subject-preview");

  await subject.fill("");
  await pasteInto(page, subject, "x".repeat(400));
  await expect(page.getByText(/Your paste was cut at 300 characters/)).toBeVisible();
  await expect(subject).toHaveValue("x".repeat(300));
  await shot(card(subject), "05-pitch-subject-cut-off");
});

test("networking: hidden goal note, shared person field", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.goto("/practice/networking");
  await page.locator("button", { has: page.getByRole("heading", { name: "Bring in someone real" }) }).click({ timeout: 60_000 });
  const person = page.getByRole("textbox", { name: "Person description" });
  await expect(person).toBeVisible({ timeout: 30_000 });
  await shot(card(person), "06-networking-person");

  // The goal step: reach it with a built-in character (as networking-characters.spec does).
  await page.goto("/practice/networking");
  await page.locator("button", { has: page.getByRole("heading", { name: "Pick someone to practice with" }) }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: /Rosa Delgado/ }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const goal = page.getByRole("textbox", { name: "Your networking goal" });
  await expect(goal).toBeVisible();
  await goal.fill("A chance to shadow a clinic day");
  await expect(page.getByTestId("hidden-note")).toContainText("They won't see this");
  await expect(page.getByTestId("influence-preview")).toHaveCount(0);
  await shot(card(goal), "07-networking-goal-hidden");
});
