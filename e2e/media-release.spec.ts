import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Every camera / mic track and AudioContext the app opens must be released when
 * the student backs out, including one the browser hands over AFTER they left.
 *
 * An init script wraps getUserMedia and AudioContext to record everything that
 * is opened, and can hold getUserMedia back ("slow device") so a test can leave
 * while a request is still in flight. No model or avatar call is made.
 *
 * Run: E2E_BASE_URL=http://localhost:3131 npx playwright test e2e/media-release.spec.ts
 */
const SHOTS =
  process.env.SHOTS_DIR ?? "/Users/ajabreu79/projects/leadership-avatar-wt/screenshots-2026-12-02/media-release";

test.use({
  permissions: ["microphone", "camera"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
});

interface MediaLog {
  tracks: MediaStreamTrack[];
  contexts: AudioContext[];
  pending: number;
  requested: number;
  /** Requests after this many wait until `releaseDevices`. */
  holdAfter: number;
  waiting: Array<() => void>;
}
type MediaWindow = Window & { __media: MediaLog };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const log: MediaLog = { tracks: [], contexts: [], pending: 0, requested: 0, holdAfter: Infinity, waiting: [] };
    (window as unknown as MediaWindow).__media = log;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      log.pending += 1;
      log.requested += 1;
      try {
        if (log.requested > log.holdAfter) await new Promise<void>((resolve) => log.waiting.push(resolve));
        const stream = await original(constraints);
        log.tracks.push(...stream.getTracks());
        return stream;
      } finally {
        log.pending -= 1;
      }
    };
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options);
        log.contexts.push(this);
      }
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
});

const snapshot = (page: Page) =>
  page.evaluate(() => {
    const m = (window as unknown as MediaWindow).__media;
    return {
      live: m.tracks.filter((t) => t.readyState === "live").map((t) => t.kind),
      openContexts: m.contexts.filter((c) => c.state !== "closed").length,
      tracks: m.tracks.length,
      pending: m.pending,
      requested: m.requested,
    };
  });

/** Nothing live, nothing pending, and it stays that way. */
async function expectReleased(page: Page, minTracks: number) {
  await page.waitForTimeout(500);
  await expect
    .poll(() => snapshot(page), { timeout: 8_000 })
    .toMatchObject({ live: [], openContexts: 0, pending: 0 });
  await page.waitForTimeout(700);
  const state = await snapshot(page);
  expect(state).toMatchObject({ live: [], openContexts: 0, pending: 0 });
  expect(state.tracks, "the check must have seen real tracks").toBeGreaterThanOrEqual(minTracks);
}

/** Lets `after` more requests through, then holds the rest open. */
const holdDevices = (page: Page, after = 0) =>
  page.evaluate((n) => {
    const m = (window as unknown as MediaWindow).__media;
    m.holdAfter = m.requested + n;
  }, after);
const releaseDevices = (page: Page) =>
  page.evaluate(() => {
    const m = (window as unknown as MediaWindow).__media;
    m.holdAfter = Infinity;
    m.waiting.splice(0).forEach((resolve) => resolve());
  });

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled", caret: "hide" });
}

async function signIn(page: Page, email = "student@case.edu", password = "student123") {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** The vendor roster needs a key; one made-up face is enough to walk the wizard. */
async function mockRoster(page: Page) {
  await page.route("**/api/interview/interviewers", (route) =>
    route.fulfill({
      json: {
        interviewers: [
          { avatarId: "e2e-avatar", name: "Test Interviewer", previewUrl: null, voice: { id: "e2e-voice", name: "Test" } },
        ],
      },
    }),
  );
}

/** Reaches the wizard by a client-side link, so browser back stays in the same document. */
async function toCameraStep(page: Page) {
  await mockRoster(page);
  await page.goto("/practice/interviews");
  await page.getByRole("link", { name: "Start general interview" }).click({ timeout: 45_000 });
  await page.waitForURL("**/practice/interviews/general", { timeout: 45_000 });
  await page.locator("main button[aria-pressed]").first().click({ timeout: 45_000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 45_000 });
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByRole("button", { name: /Continue to camera setup/ }).click();
  await expect(page.getByRole("heading", { name: /Practice with your camera on/ })).toBeVisible();
}

async function chooseCameraOn(page: Page) {
  await page.getByRole("button", { name: /Practice with my camera on/ }).click();
  const consent = page.getByRole("button", { name: /I understand/ });
  await consent.or(page.getByTestId("device-check")).first().waitFor({ timeout: 30_000 });
  if (await consent.isVisible()) await consent.click();
  await expect(page.getByTestId("device-check")).toBeVisible({ timeout: 20_000 });
}

/** In-app navigation that keeps the document (and so __media) alive. */
const appLink = (page: Page) =>
  page.locator('a[href="/home"], a[href="/"], aside a[href^="/"], nav a[href^="/"]').locator("visible=true").first();

test.describe("device check", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await toCameraStep(page);
  });

  for (const exit of ["back button", "app link", "browser back", "pagehide"] as const) {
    for (const slow of [false, true]) {
      test(`${exit}${slow ? " while the devices are still opening" : ""}`, async ({ page }) => {
        if (slow) {
          // The consent probe opens and stops one camera first; hold everything after it.
          await holdDevices(page, 1);
        }
        await chooseCameraOn(page);
        if (slow) {
          await expect.poll(async () => (await snapshot(page)).pending, { timeout: 10_000 }).toBeGreaterThan(0);
        } else {
          await expect(page.getByTestId("mic-status")).toHaveText(/We can hear you/, { timeout: 20_000 });
          if (exit === "back button") await shot(page, "01-device-check-live");
        }

        if (exit === "back button") {
          await page.getByRole("button", { name: "Back", exact: true }).click();
          await expect(page.getByRole("heading", { name: /Practice with your camera on/ })).toBeVisible();
        } else if (exit === "app link") {
          await appLink(page).click();
          await expect(page.getByTestId("device-check")).toHaveCount(0, { timeout: 30_000 });
        } else if (exit === "browser back") {
          await page.evaluate(() => window.history.back());
          await expect(page.getByTestId("device-check")).toHaveCount(0, { timeout: 30_000 });
        } else {
          await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
        }
        if (slow) await releaseDevices(page);
        await expectReleased(page, slow ? 1 : 2);
        if (!slow) await shot(page, `02-after-${exit.replace(" ", "-")}`);
      });
    }
  }
});

/** The status probe says avatars work, but the token call never answers: no vendor call is made. */
async function mockAvatar(page: Page, token: "hang" | "fail") {
  await page.route("**/api/avatar/status", (route) =>
    route.fulfill({ json: { configured: true, probeOk: true, probeCode: "ok", heygenConfigured: true } }),
  );
  await page.route("**/api/avatar/get-access-token", async (route) => {
    if (token === "fail") await route.fulfill({ status: 503, json: { error: "off", code: "HEYGEN_MISSING_KEY" } });
  });
  // Anything that would reach a model.
  await page.route("**/api/interaction/chat", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/audio/**", (route) => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/practice/session/abandon", (route) => route.fulfill({ json: { ok: true } }));
}

const recordButton = (page: Page) =>
  page.locator('button:visible').filter({ has: page.locator("svg") })
    .and(page.getByRole("button", { name: /Start recording answer|Tap to talk|^Stop recording/ })).first();

type Exit = { name: string; leave: (page: Page) => Promise<void> };
const pagehide: Exit = {
  name: "pagehide",
  leave: async (page) => {
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  },
};
const browserBack: Exit = { name: "browser back", leave: async (page) => { await page.evaluate(() => window.history.back()); } };

/** Press record, then leave either mid-recording or while the mic is still opening. */
async function recordThenLeave(page: Page, exit: Exit, slow: boolean, shotName: string) {
  if (slow) await holdDevices(page);
  const before = (await snapshot(page)).requested;
  await recordButton(page).click();
  await expect.poll(async () => (await snapshot(page)).requested).toBeGreaterThan(before);
  if (!slow) {
    await expect.poll(async () => (await snapshot(page)).live).toContain("audio");
    await page.waitForTimeout(600);
    await shot(page, `${shotName}-live`);
  }
  await exit.leave(page);
  await page.waitForTimeout(300);
  if (slow) await releaseDevices(page);
  await expectReleased(page, 1);
  if (!slow) await shot(page, `${shotName}-after-${exit.name.replace(/ /g, "-")}`);
}

// ---------------------------------------------------------------------------
// Live coding interview: the shared recorder and the shared camera capture.
// ---------------------------------------------------------------------------
test.describe("live coding interview", () => {
  async function openRoom(page: Page) {
    await mockRoster(page);
    await mockAvatar(page, "fail");
    await page.goto("/practice/interviews/industry-specific");
    await page.locator('a[href^="/practice/interviews/technical"]').first().click({ timeout: 45_000 });
    await page.waitForURL("**/practice/interviews/technical**", { timeout: 45_000 });
    await expect(page.getByRole("heading", { name: /want to practise/i })).toBeVisible({ timeout: 45_000 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByRole("button", { pressed: true }).first()).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    for (let i = 0; i < 2; i += 1) await page.getByRole("button", { name: /Skip for now/i }).first().click();
    await page.getByRole("button", { name: /Continue to camera setup/i }).click();
    await chooseCameraOn(page);
    await page.getByRole("button", { name: /Begin coding session/i }).evaluate((b) => (b as HTMLButtonElement).click());
    await expect(page.locator(".cm-editor")).toBeVisible({ timeout: 45_000 });
  }

  const leave: Exit = {
    name: "leave button",
    leave: async (page) => {
      await page.getByRole("button", { name: "Leave interview" }).click();
      await page.getByRole("button", { name: "Leave without a report" }).click();
    },
  };

  for (const exit of [leave, browserBack, pagehide]) {
    for (const slow of [false, true]) {
      test(`${exit.name}${slow ? " while the mic is still opening" : ""}`, async ({ page }) => {
        test.setTimeout(120_000);
        await signIn(page);
        await openRoom(page);
        await expect.poll(async () => (await snapshot(page)).live, { timeout: 30_000 }).toEqual(["video"]);
        await expect(recordButton(page)).toBeEnabled({ timeout: 30_000 });
        await recordThenLeave(page, exit, slow, "03-coding-room");
      });
    }
  }

  test("browser back while the camera is still opening", async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page);
    // Let the probe, preview camera and preview mic through (and their Strict Mode repeats), hold the room's camera.
    await page.route("**/api/practice/session/start", async (route) => {
      await holdDevices(page);
      await route.continue();
    });
    await openRoom(page);
    await expect.poll(async () => (await snapshot(page)).pending, { timeout: 30_000 }).toBeGreaterThan(0);
    await browserBack.leave(page);
    await expect(page.locator(".cm-editor")).toHaveCount(0, { timeout: 30_000 });
    await releaseDevices(page);
    await expectReleased(page, 3);
  });
});

// ---------------------------------------------------------------------------
// Case rooms: their own recorder. `ownerId` picks the student-scenario room.
// ---------------------------------------------------------------------------
const CASE_ID = "e2e-media-case";
for (const kind of ["staff case", "student scenario"] as const) {
  test.describe(kind, () => {
    async function openRoom(page: Page) {
      await mockAvatar(page, "hang");
      const caseStudy = {
        id: CASE_ID, name: "Media release case", backgroundInfo: "Background.", cohortIds: [], published: true,
        avatars: [{ id: "a1", name: "Pat Example", role: "Manager", additionalInfo: "", avatarId: "e2e-avatar", voiceId: "e2e-voice" }],
        createdBy: "e2e", lastEditedBy: "e2e", createdAt: "2026-01-01", lastEditedAt: "2026-01-01",
        ...(kind === "student scenario" ? { ownerId: "e2e-owner" } : {}),
      };
      const log = {
        id: "e2e-log", studentEmail: "student@case.edu", studentName: "Student", caseId: CASE_ID, caseName: caseStudy.name,
        cohortId: "", attemptNumber: 1, mode: "explore", status: "in_progress", roleInteractions: {}, events: [],
        startedAt: Date.now(), lastSavedAt: Date.now(), totalMessages: 0, totalTimeSeconds: 0, createdAt: "", updatedAt: "",
      };
      await page.route("**/api/case/get**", (route) => route.fulfill({ json: { caseStudy } }));
      await page.route("**/api/interaction/get**", (route) => route.fulfill({ json: { logs: [] } }));
      await page.route("**/api/interaction/start", (route) => route.fulfill({ json: { log } }));
      await page.route("**/api/interaction/save", (route) => route.fulfill({ json: { ok: true } }));
      await page.route("**/api/practice/session/start", (route) =>
        route.fulfill({ json: { reportId: "e2e-report", cameraMode: "ON", log } }),
      );
      // Arrive by a client-side navigation so browser back keeps the document.
      await page.goto("/practice/interviews");
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.evaluate((url) => (window as unknown as { next: { router: { push(u: string): void } } }).next.router.push(url), `/practice/case-studies/${CASE_ID}`);
      await page.waitForURL(`**/practice/case-studies/${CASE_ID}`, { timeout: 45_000 });
      if (kind === "staff case") {
        await page.getByRole("button", { name: /Explore/ }).first().click({ timeout: 45_000 });
      } else {
        await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 45_000 });
        await chooseCameraOn(page);
        await page.getByTestId("device-check-start").click();
      }
      await page.getByText("Pat Example").first().click({ timeout: 45_000 });
      await page.getByRole("button", { name: "Avatar", exact: true }).first().click({ timeout: 30_000 });
      await expect(recordButton(page)).toBeEnabled({ timeout: 30_000 });
    }

    const toPeople: Exit = {
      name: "all people",
      leave: async (page) => { await page.getByRole("button", { name: "All people" }).first().click(); },
    };

    for (const exit of kind === "staff case" ? [browserBack, pagehide, toPeople] : [browserBack, pagehide]) {
      for (const slow of [false, true]) {
        test(`${exit.name}${slow ? " while the mic is still opening" : ""}`, async ({ page }) => {
          test.setTimeout(120_000);
          await signIn(page);
          await openRoom(page);
          await recordThenLeave(page, exit, slow, kind === "staff case" ? "04-staff-case" : "05-scenario");
        });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Kiosk touch screen.
// ---------------------------------------------------------------------------
test.describe("kiosk", () => {
  for (const exit of [
    {
      name: "end conversation",
      leave: async (page: Page) => {
        // Icon-only button: find it through the label under it.
        await page.locator("div", { has: page.getByText("End Conversation", { exact: true }) }).last().getByRole("button").click();
      },
    },
    pagehide,
  ]) {
    for (const slow of [false, true]) {
      test(`${exit.name}${slow ? " while the mic is still opening" : ""}`, async ({ page }) => {
        await mockAvatar(page, "hang");
        const avatar = {
          id: "k1", name: "Kiosk Example", title: "Professor", systemPrompt: "", published: true,
          conversationStarters: [{ title: "Say hello", question: "Hello?", openingRemarks: "Hi there." }],
          createdBy: "e2e", lastEditedBy: "e2e", createdAt: "2026-01-01", lastEditedAt: "2026-01-01",
          localVersion: 1, remoteVersion: 1, isDirty: false,
        };
        await page.route("**/api/avatar/sync**", (route) => route.fulfill({ status: 503, json: {} }));
        await page.route("**/api/chat/**", (route) => route.fulfill({ json: { ok: true } }));
        await page.route("**/api/llm/**", (route) => route.fulfill({ status: 503, json: {} }));
        await page.route("**/api/avatar/interrupt", (route) => route.fulfill({ json: { ok: true } }));
        await signIn(page, "admin@example.com", "admin123");
        await page.goto("/kiosk/touch-screen");
        // The roster lives in IndexedDB; put one avatar there and reload.
        await page.waitForTimeout(2000);
        await page.evaluate((a) => new Promise<void>((resolve, reject) => {
          void indexedDB.databases().then((dbs) => {
            const name = dbs.map((d) => d.name!).find((n) => /avatar/i.test(n));
            if (!name) return reject(new Error("no avatar db"));
            const open = indexedDB.open(name);
            open.onsuccess = () => {
              const tx = open.result.transaction("avatars", "readwrite");
              tx.objectStore("avatars").put(a);
              tx.oncomplete = () => { open.result.close(); resolve(); };
              tx.onerror = () => reject(tx.error);
            };
          });
        }), avatar);
        await page.reload();
        await page.getByText("Kiosk Example").first().click({ timeout: 30_000 });
        await page.getByText("Say hello").first().click();
        const mic = page.locator("button.rounded-full.w-48");
        await expect(mic).toBeEnabled({ timeout: 20_000 });
        if (slow) await holdDevices(page);
        await mic.click();
        await expect.poll(async () => (await snapshot(page)).requested).toBeGreaterThan(0);
        if (!slow) {
          await expect.poll(async () => (await snapshot(page)).live).toEqual(["audio"]);
          await shot(page, "06-kiosk-live");
        }
        await exit.leave(page);
        if (slow) await releaseDevices(page);
        await expectReleased(page, 1);
        if (!slow) await shot(page, `06-kiosk-after-${exit.name.replace(/ /g, "-")}`);
      });
    }
  }
});
