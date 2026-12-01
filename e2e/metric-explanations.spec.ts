import { expect, test, type Page } from "@playwright/test";

// Issue #125: every delivery metric in a report has a collapsed,
// keyboard-accessible "How it's measured" explainer.

const SHOTS = ".loop-shots/issue-125";
const ALICE = { email: "alice.johnson@case.edu", password: "student123" };
// Existing test-account report: general interview with camera and voice.
const INTERVIEW = "2cd23e87-49e4-4d94-a5b3-aeaa048589f5";

async function signIn(page: Page) {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(ALICE.email);
  await page.locator('input[type="password"]').fill(ALICE.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function openTab(page: Page, name: string) {
  await page.goto(`/reports/${INTERVIEW}`);
  const tab = page.getByRole("tab", { name, exact: true });
  await expect(tab).toBeVisible({ timeout: 45_000 });
  await tab.click();
  return page.getByRole("tabpanel");
}

function explainer(scope: ReturnType<Page["getByRole"]>, label: string) {
  return scope.getByRole("button", { name: `How it's measured for ${label}`, exact: true });
}

for (const [name, viewport] of [
  ["1440", { width: 1440, height: 900 }],
  ["375", { width: 375, height: 800 }],
] as const) {
  test.describe(`metric explanations at ${name}`, () => {
    test.use({ viewport });

    test("Delivery tab rows explain how they are measured", async ({ page }) => {
      await signIn(page);
      const panel = await openTab(page, "Delivery");

      // Every scored camera and voice row carries an explainer.
      for (const label of ["Eye contact", "Framing", "Lighting", "Steadiness", "Pace", "Filler words", "Pauses", "Volume"]) {
        const button = explainer(panel, label);
        await expect(button).toBeVisible();
        await expect(button).toHaveAttribute("aria-expanded", "false");
        const controls = await button.getAttribute("aria-controls");
        await expect(page.locator(`[id="${controls}"]`)).toBeHidden();
      }
      await panel.screenshot({ path: `${SHOTS}/delivery-collapsed-${name}.png` });

      // Mouse opens eye contact; the copy matches the head-pose cone.
      const eye = explainer(panel, "Eye contact");
      await eye.click();
      await expect(eye).toHaveAttribute("aria-expanded", "true");
      const eyePanel = page.locator(`[id="${await eye.getAttribute("aria-controls")}"]`);
      await expect(eyePanel).toBeVisible();
      await expect(eyePanel).toContainText("25°");
      await expect(eyePanel).toContainText("not your pupils");

      // Keyboard opens volume.
      const volume = explainer(panel, "Volume");
      await volume.focus();
      await page.keyboard.press("Enter");
      await expect(volume).toHaveAttribute("aria-expanded", "true");
      const volumePanel = page.locator(`[id="${await volume.getAttribute("aria-controls")}"]`);
      await expect(volumePanel).toContainText("ten times a second");
      await expect(volume).toBeFocused();
      await panel.screenshot({ path: `${SHOTS}/delivery-open-${name}.png` });
      await eye.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/delivery-open-viewport-${name}.png` });

      // And closes it again.
      await page.keyboard.press("Space");
      await expect(volume).toHaveAttribute("aria-expanded", "false");
      await expect(volumePanel).toBeHidden();
    });

    test("Statistics figures explain how they are measured", async ({ page }) => {
      await signIn(page);
      const panel = await openTab(page, "Statistics");

      for (const label of ["Speech rate", "Filler words", "Pauses", "Volume consistency", "Eye contact", "Framing", "Speaking time"]) {
        await expect(explainer(panel, label)).toHaveAttribute("aria-expanded", "false");
      }
      await panel.screenshot({ path: `${SHOTS}/statistics-collapsed-${name}.png` });

      const volume = explainer(panel, "Volume consistency");
      await volume.click();
      await expect(page.locator(`[id="${await volume.getAttribute("aria-controls")}"]`)).toContainText("85% or more");
      const eye = explainer(panel, "Eye contact");
      await eye.click();
      await expect(page.locator(`[id="${await eye.getAttribute("aria-controls")}"]`)).toContainText("20° up or down");
      await panel.screenshot({ path: `${SHOTS}/statistics-open-${name}.png` });
      await eye.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${SHOTS}/statistics-open-viewport-${name}.png` });
    });
  });
}
