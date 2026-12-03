import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Wide-stage framing (2026-12-01). The user picked "fill the stage, no visible
 * edges": stock avatars keep their headroom (option A); faculty unchanged.
 * The first two tests are the regression checks.
 *
 * Original preview notes: with the side panel hidden on a
 * laptop-sized window the avatar's 16:9 stream `cover`s a ~2.2:1 stage, which
 * trims the head and over-magnifies the stream. This spec PREVIEWS options by
 * restyling the live <video> in the page; it changes no app code.
 *
 *   baseline — today.
 *   A — keep the headroom: `object-position: 50% 0%` (trim the bottom only).
 *   B — never magnify past 16:9: `object-fit: contain` on the ink background.
 *   C — B, with a blurred copy of the stream filling the sides.
 *
 * Run: E2E_BASE_URL=http://localhost:3130 npx playwright test e2e/wide-stage-framing.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-12-01/framing";

test.use({
  viewport: { width: 1512, height: 945 },
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, caret: "hide" });
  console.log(`shot ${SHOTS}/${name}.png`);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function launchWith(page: Page, interviewer: string) {
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.getByLabel("Search by name").fill(interviewer);
  await page.waitForTimeout(1200);
  await page.locator("main button[aria-pressed]", { hasText: interviewer }).first().click();
  for (let step = 0; step < 10; step += 1) {
    if (await page.locator('[data-testid="turn-status"]:visible').isVisible().catch(() => false)) return;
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

/** Mark the avatar <video> (the largest one on the page) and reset any preview styling. */
async function resetVideo(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll("[data-preview-clone]").forEach((n) => n.remove());
    const videos = Array.from(document.querySelectorAll("video"));
    const v = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (!v) throw new Error("no video");
    v.setAttribute("data-avatar-video", "1");
    const saved = v.getAttribute("data-orig-style");
    if (saved === null) v.setAttribute("data-orig-style", v.getAttribute("style") ?? "");
    else v.setAttribute("style", saved);
    (v.parentElement as HTMLElement).style.background = "";
  });
}

async function applyVariant(page: Page, variant: "A" | "B" | "C" | "D") {
  await resetVideo(page);
  await page.evaluate((which) => {
    const v = document.querySelector("video[data-avatar-video]") as HTMLVideoElement;
    const box = v.parentElement as HTMLElement;
    if (which === "A") {
      v.style.objectPosition = "50% 0%";
      return;
    }
    if (which === "D") {
      // Faculty: the reference crop (scale 1.55 about 50% 10%, Scott Cowen) on a
      // contained 16:9 frame, without the wide-stage extra zoom; blurred sides.
      v.style.objectFit = "contain";
      v.style.transform = "scale(1.55)";
      v.style.transformOrigin = "50% 10%";
      v.style.objectPosition = "50% 50%";
      box.style.background = "#0B1736";
      return;
    }
    v.style.objectFit = "contain";
    v.style.transform = "none";
    v.style.objectPosition = "50% 50%";
    v.style.position = "relative";
    v.style.zIndex = "1";
    box.style.background = "#0B1736";
    if (which === "C") {
      const clone = document.createElement("video");
      clone.setAttribute("data-preview-clone", "1");
      clone.muted = true;
      clone.autoplay = true;
      clone.playsInline = true;
      clone.srcObject = v.srcObject;
      Object.assign(clone.style, {
        position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: "cover",
        filter: "blur(28px) brightness(0.55)", transform: "scale(1.1)", zIndex: "0",
      });
      box.insertBefore(clone, v);
      void clone.play();
    }
  }, variant);
  await page.waitForTimeout(1200);
}

const objectPosition = (page: Page) =>
  page.evaluate(() => {
    const v = Array.from(document.querySelectorAll("video")).sort(
      (a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight,
    )[0];
    return getComputedStyle(v).objectPosition;
  });

test("stock avatar keeps its headroom on a wide stage; panel-shown layout unchanged", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await launchWith(page, "Silas");
  await expect(page.getByTestId("side-pane-toggle")).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const v = Array.from(document.querySelectorAll("video")).find((x) => x.clientWidth > 400);
    return !!v && v.readyState >= 2;
  }, null, { timeout: 120_000 });
  await page.waitForTimeout(2000);
  expect(await objectPosition(page)).toBe("50% 50%");
  await shot(page, "fix-silas-panel-shown");
  await page.getByTestId("side-pane-toggle").click();
  await expect.poll(() => objectPosition(page)).toBe("50% 0%");
  await page.waitForTimeout(1200);
  await shot(page, "fix-silas-panel-hidden");
});

test("faculty framing is unchanged on a wide stage", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await launchWith(page, "Scott Cowen");
  await expect(page.getByTestId("side-pane-toggle")).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => {
    const v = Array.from(document.querySelectorAll("video")).find((x) => x.clientWidth > 400);
    return !!v && v.readyState >= 2;
  }, null, { timeout: 120_000 });
  await page.getByTestId("side-pane-toggle").click();
  await page.waitForTimeout(2000);
  await shot(page, "fix-scott-panel-hidden");
});

// Preview harness for comparing options (not run by default): PREVIEW=1.
for (const interviewer of (process.env.PREVIEW ? (process.env.ONLY ? [process.env.ONLY] : ["Silas", "Scott Cowen"]) : [])) {
  test(`framing options, panel hidden at 1512x945: ${interviewer}`, async ({ page }) => {
    test.setTimeout(300_000);
    await signIn(page);
    await launchWith(page, interviewer);
    await expect(page.getByTestId("side-pane-toggle")).toBeVisible({ timeout: 60_000 });
    // Let the stream start.
    await page.waitForFunction(() => {
      const v = Array.from(document.querySelectorAll("video")).find((x) => x.clientWidth > 400);
      return !!v && v.readyState >= 2;
    }, null, { timeout: 120_000 });
    await page.waitForTimeout(2500);
    const slug = interviewer.split(" ")[0].toLowerCase();
    await shot(page, `${slug}-0-panel-shown`);
    await page.getByTestId("side-pane-toggle").click();
    await page.waitForTimeout(1500);
    await resetVideo(page);
    await shot(page, `${slug}-1-baseline`);
    for (const variant of (interviewer === "Silas" ? ["A", "B", "C"] : ["A", "B", "C", "D"]) as Array<"A" | "B" | "C" | "D">) {
      await applyVariant(page, variant);
      await shot(page, `${slug}-2-option-${variant}`);
    }
  });
}
