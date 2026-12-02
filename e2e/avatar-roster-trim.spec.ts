import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * 2026-12-01 roster trim: the pickers offer the 5 Weatherhead faculty + 12
 * chosen stock faces (17), grouped "Weatherhead faculty" / "Men" / "Women"
 * by voice (role sections and the Voice filter removed). Modes' own cast faces stay in the
 * catalog: a networking character's suggested face is still offered even when
 * it isn't one of the 19.
 * Run: E2E_BASE_URL=http://localhost:3131 npx playwright test e2e/avatar-roster-trim.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-12-01/avatar-roster";

const KEEP = ["Shawn", "Dexter", "Pedro", "James", "Daniel", "Silas", "Ann", "June", "Amina", "Katya", "Marianne", "Grace"];
const FACULTY = ["Scott Cowen", "Richard Boyatsis", "Michael Goldberg", "John Paul Stephens", "Jenny Hawkins"];
const GONE = ["Julia", "Anthony", "Wayne", "Chloe", "Olivia", "Rachel", "Bryan", "Elenora", "Judy", "Helen", "Thaddeus", "Natalie"];

test.use({ viewport: { width: 1440, height: 900 } });

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

const cardNames = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll("main button[aria-pressed]")).map((b) => (b.textContent ?? "").replace(/\s+/g, " ").trim()),
  );

test("interviewer picker: 17 faces in faculty / Men / Women, no role headings", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000);
  const names = await cardNames(page);
  console.log(`${names.length} cards`);
  expect(names.length).toBe(17);
  for (const n of [...KEEP, ...FACULTY]) expect(names.some((c) => c.includes(n)), `${n} offered`).toBe(true);
  for (const n of GONE) expect(names.some((c) => c.startsWith(n) || c.includes(` ${n} `)), `${n} hidden`).toBe(false);
  await expect(page.getByText("Weatherhead faculty", { exact: false }).first()).toBeVisible();
  await expect(page.locator("#interviewer-group-male")).toHaveText("Men");
  await expect(page.locator("#interviewer-group-female")).toHaveText("Women");
  for (const h of ["Hiring and HR", "Legal", "Technical", "Coaching", "General business"]) {
    await expect(page.getByRole("heading", { name: h, exact: true })).toHaveCount(0);
  }
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/01-interviewer-picker.png`, fullPage: true });
});

test("networking: no field filter; a cast face outside the picker list is still suggested", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.goto("/practice/networking");
  await page.locator("button", { has: page.getByRole("heading", { name: "Pick someone to practice with" }) }).click({ timeout: 60_000 });
  await expect(page.getByRole("radiogroup", { name: "Filter by field" })).toHaveCount(0);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/02-networking-people.png`, fullPage: true });
  // Rosa Delgado's suggested face is Anna, who is not in the picker list.
  await page.getByRole("button", { name: /Rosa Delgado/ }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("textbox", { name: "Your networking goal" }).fill("A chance to shadow a clinic day");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const firstCard = page.locator("section[aria-labelledby='interviewer-heading'] .grid > button").first();
  await expect(firstCard).toContainText("Anna", { timeout: 60_000 });
  await expect(firstCard).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(1500);
  const names = await cardNames(page);
  console.log(`networking face step: ${names.length} cards; first: ${names[0]}`);
  expect(names.length).toBe(18);
  await page.screenshot({ path: `${SHOTS}/03-networking-face-step.png`, fullPage: true });
});

test("quick-find tabs: All / Weatherhead faculty / Men / Women", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  const tabs = page.getByRole("tablist", { name: "Show interviewers" });
  await expect(tabs.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  for (const [label, count] of [["Men", 6], ["Women", 6], ["Weatherhead faculty", 5], ["All", 17]] as const) {
    await tabs.getByRole("tab", { name: new RegExp(`^${label}`) }).click();
    await expect.poll(async () => (await cardNames(page)).length).toBe(count);
    await expect(tabs.getByRole("tab", { name: new RegExp(`^${label}`) })).toHaveAttribute("aria-selected", "true");
    if (label === "Women") {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/09-tabs-women.png` });
    }
  }
  await page.screenshot({ path: `${SHOTS}/10-tabs-all.png` });
});
