import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";

/**
 * 2026-12-01: the "Set a measured pace" panel shows only on the interview
 * briefing step, not above the interviewer picker and every other step.
 * Run: E2E_BASE_URL=http://localhost:3132 npx playwright test e2e/pace-guidance-placement.spec.ts
 */
const D = process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-12-01/avatar-roster";
test.use({ viewport: { width: 1440, height: 900 } });

test("pace panel: not on the picker, shown on the briefing step", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/login");
  await page.locator('input[type="email"]').fill("student@case.edu");
  await page.locator('input[type="password"]').fill("student123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByText("Set a measured pace")).toHaveCount(0);
  mkdirSync(D, { recursive: true });
  await page.screenshot({ path: `${D}/07-picker-no-pace-panel.png` });
  for (let i = 0; i < 6 && !(await page.getByText("Set a measured pace").isVisible().catch(() => false)); i += 1) {
    for (const name of [/^Continue$/, /Skip for now/]) {
      const b = page.getByRole("button", { name }).first();
      if (await b.isVisible().catch(() => false)) { await b.click(); break; }
    }
    await page.waitForTimeout(900);
  }
  await expect(page.getByText("Set a measured pace")).toBeVisible();
  await page.screenshot({ path: `${D}/08-briefing-with-pace-panel.png` });
});
