import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Pitch deck session: the timer, slide, thumbnails and the two video tiles
 * must not sit on top of each other. Deck, session and avatar services are
 * stubbed, so this needs only a seeded local database.
 */
const SHOTS = process.env.SHOTS_DIR ?? ".loop-shots/pitch-deck-overlap";
const SLIDES = 12;

test.use({
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
  },
});

async function stub(page: Page) {
  const slides = Array.from({ length: SLIDES }, (_, index) => ({
    index, widthPx: 1600, heightPx: 900, text: `Slide ${index + 1}`,
  }));
  await page.route("**/api/practice/deck/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const slide = path.match(/\/slide\/(\d+)$/);
    if (slide) {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#fff"/><text x="80" y="160" font-size="90" fill="#003071">Slide ${Number(slide[1]) + 1}</text><text x="1180" y="120" font-size="60" fill="#003071">Top right</text></svg>`,
      });
    }
    if (path.endsWith("/capabilities")) return route.fulfill({ json: { pptx: true } });
    if (path.endsWith("/upload")) {
      return route.fulfill({ status: 201, json: { deckId: "stub", slideCount: SLIDES, slides, format: "pdf" } });
    }
    return route.fulfill({ json: { deckId: "stub", slideCount: SLIDES, slides } });
  });
  await page.route("**/api/interview/interviewers", (route) =>
    route.fulfill({ json: { interviewers: [{ avatarId: "stub", name: "Ann", previewUrl: null, voice: { id: "v", name: "Ann" }, gender: "female", pickable: true }] } }));
  await page.route("**/api/practice/session/start", (route) =>
    route.fulfill({ json: { reportId: "stub-report", cameraMode: "ON" } }));
}

async function launch(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
  await page.goto("/practice/pitches/deck/pitch-general");
  await expect(page.getByRole("heading", { name: "Upload your pitch deck" })).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  await page.locator('input[type="file"]').setInputFiles({
    name: "deck.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 stub"),
  });
  const viewer = page.getByRole("region", { name: "Pitch deck viewer" });
  for (let i = 0; i < 25; i += 1) {
    if (await viewer.isVisible().catch(() => false)) return;
    for (const name of [/Continue to camera setup/, /I understand/, /Practice with my camera on/, /^Start(?! recording)/, /^Begin/, /^Join/, /^Continue/, /Skip for now/]) {
      const button = page.getByRole("button", { name }).first();
      if ((await button.isVisible().catch(() => false)) && (await button.isEnabled().catch(() => false))) {
        await button.click();
        break;
      }
    }
    const card = page.locator("main button[aria-pressed=false]").first();
    if (i % 4 === 3 && (await card.isVisible().catch(() => false))) await card.click().catch(() => {});
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: `${SHOTS}/stuck.png` });
  await expect(viewer).toBeVisible();
}

async function overlaps(page: Page) {
  return page.evaluate(() => {
    const viewer = document.querySelector('[aria-label="Pitch deck viewer"]')!;
    const timer = document.querySelector('[aria-label$="session timer"]')!;
    const timerBox = timer.getAttribute("aria-expanded") === "true" ? timer.parentElement! : timer;
    const self = document.querySelector('[data-testid="self-view-stand-in"]');
    const parts: Record<string, Element | null | undefined> = {
      back: document.querySelector('[aria-label="Leave interview"]'),
      end: document.querySelector('[aria-label^="End "]'),
      timer: timerBox,
      counter: viewer.querySelector("p.tabular-nums"),
      slide: viewer.querySelector('img[alt^="Slide "][alt*=" of "]')!.parentElement,
      thumbs: viewer.querySelector('[aria-label="Slide thumbnails"]'),
      avatar: document.querySelector('[aria-label^="Live video of"], [aria-label="Live investor video"]'),
      self,
    };
    const stage = viewer.closest("section")!.getBoundingClientRect();
    const out: string[] = [];
    const rects = Object.entries(parts).flatMap(([name, el]) => {
      if (!el) { out.push(`missing ${name}`); return []; }
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) out.push(`empty ${name}`);
      if (r.left < stage.left - 1 || r.right > stage.right + 1 || r.top < stage.top - 1 || r.bottom > stage.bottom + 1) out.push(`${name} leaves stage`);
      return [{ name, r }];
    });
    for (let i = 0; i < rects.length; i += 1) for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i].r, b = rects[j].r;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) out.push(`${rects[i].name} x ${rects[j].name} (${Math.round(w)}x${Math.round(h)})`);
    }
    const s = rects.find((x) => x.name === "slide")?.r;
    console.log(`slide ${s?.width}x${s?.height}`);
    return { out, slide: s ? [Math.round(s.width), Math.round(s.height)] : [] };
  });
}

test("pitch deck session: nothing overlaps", async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(SHOTS, { recursive: true });
  await stub(page);
  await page.setViewportSize({ width: 1440, height: 765 });
  await launch(page);
  await page.waitForTimeout(2500);
  // The real self-view waits for a live avatar; this stand-in copies the size
  // and position classes of components/session/SelfViewThumbnail.tsx.
  await page.evaluate(() => {
    const tile = document.createElement("div");
    tile.dataset.testid = "self-view-stand-in";
    tile.className = "absolute bottom-3 right-3 z-20 h-[72px] w-24 sm:bottom-4 sm:right-4 sm:h-[120px] sm:w-40 overflow-hidden rounded-xl border border-white/20 bg-black/80 pointer-events-none shadow-xl text-white";
    tile.textContent = "You (stand-in)";
    document.querySelector('[aria-label="Pitch deck viewer"]')!.closest("section")!.append(tile);
  });
  for (const [width, height] of [[1440, 765], [1440, 900], [1280, 680], [1920, 1080], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    for (const hidden of [false, true]) {
      if (hidden) await page.getByTestId("side-pane-toggle").click();
      await page.waitForTimeout(600);
      const result = await overlaps(page);
      const name = `${width}x${height}${hidden ? "-pane-hidden" : ""}`;
      console.log(name, JSON.stringify(result));
      await page.screenshot({ path: `${SHOTS}/${name}.png` });
      expect.soft(result.out, name).toEqual([]);
      expect.soft(result.slide[1], `${name} slide height`).toBeGreaterThan(180);
      if (hidden) await page.getByTestId("side-pane-toggle").click();
    }
  }
});
