import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Issue #114: the pitch-deck step advertises PowerPoint (.pptx) but rejected
 * it. This drives the real wizard step with a real .pptx and checks what the
 * student sees.
 *
 * Which branch runs depends on the server's DECK_CONVERT_* env:
 *   DECK_E2E_EXPECT=unconfigured  (no DECK_CONVERT_URL on the server)
 *     → the "can't process PowerPoint" message, with the PDF workaround.
 *   DECK_E2E_EXPECT=converted     (server points at a Gotenberg host)
 *     → slide thumbnails render and Continue unlocks.
 *
 * Writes under student@case.edu only: an accepted upload stores one private
 * deck in S3 for that test account.
 */

const SHOTS = ".loop-shots/issue-114";
const EXPECT = process.env.DECK_E2E_EXPECT ?? "converted";
const FIXTURE =
  process.env.DECK_E2E_FIXTURE ??
  join(__dirname, "..", "scripts", "fixtures", "spike-deck.pptx");

async function signIn(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  const email = page.locator('input[type="email"]');
  await expect(async () => {
    await email.fill("student@case.edu");
    await expect(email).toHaveValue("student@case.edu", { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
}

test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }));

test(`pitch deck .pptx upload (${EXPECT})`, async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.goto("/practice/pitches/deck/pitch-general");
  await expect(
    page.getByRole("heading", { name: "Upload your pitch deck" }),
  ).toBeVisible({ timeout: 30_000 });

  const uploadRes = page.waitForResponse(
    (r) => r.url().includes("/api/practice/deck/upload"),
    { timeout: 90_000 },
  );
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  const res = await uploadRes;
  const body = await res.json();
  console.log("upload status", res.status(), JSON.stringify(body));

  if (EXPECT === "unconfigured") {
    expect(res.status()).toBe(502);
    expect(body.code).toBe("backend-unconfigured");
    await expect(
      page.getByRole("heading", { name: "PowerPoint decks can't be processed right now." }),
    ).toBeVisible();
    await expect(page.getByText(/export your deck as a PDF/i).first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/1-pptx-rejected-unconfigured.png`, fullPage: true });
    return;
  }

  expect(res.status()).toBe(201);
  expect(body.format).toBe("pptx");
  expect(body.slideCount).toBeGreaterThan(0);
  const thumbs = page.locator('img[alt^="Slide "]');
  await expect(thumbs).toHaveCount(body.slideCount);
  // The first thumbnail paints in the strip (the rest are lazy, off-screen)…
  await expect(async () => {
    const loaded = await thumbs.first().evaluate(
      (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0,
    );
    expect(loaded).toBe(true);
  }).toPass({ timeout: 30_000 });
  // …and every thumbnail is served as a PNG by the authenticated byte route.
  for (let i = 0; i < body.slideCount; i++) {
    const t = await page.request.get(`/api/practice/deck/${body.deckId}/slide/${i}?v=thumb`);
    expect(t.status(), `thumb ${i}`).toBe(200);
    expect(t.headers()["content-type"]).toContain("image/png");
  }
  await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/2-pptx-converted-thumbs.png`, fullPage: true });

  // Full-size renders, to judge font/layout fidelity by eye.
  // DECK_E2E_SLIDES picks which (0-based, comma-separated); default 0,1.
  const picks = (process.env.DECK_E2E_SLIDES ?? "0,1")
    .split(",")
    .map(Number)
    .filter((n) => n < body.slideCount);
  for (const n of picks) {
    const full = await page.request.get(`/api/practice/deck/${body.deckId}/slide/${n}`);
    expect(full.status(), `slide ${n}`).toBe(200);
    writeFileSync(`${SHOTS}/3-pptx-slide${n + 1}-full.png`, await full.body());
  }
});
