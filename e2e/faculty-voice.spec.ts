import { expect, test, type Page } from "@playwright/test";

/**
 * Voice gender for the five Weatherhead faculty, and the Men / Women
 * grouping that replaced the Voice filter (2026-12-01).
 *
 * WHY THIS EXISTS. The faculty speak with custom voices absent from HeyGen's
 * preset catalog, so the vendor supplies no gender for them and the picker's
 * "absent means always-visible" rule kept all five under BOTH choices: a
 * student asking for a female voice was shown four male instructors, and one
 * asking for a male voice was shown Jenny Hawkins. `FACULTY_VOICE_GENDER`
 * curates the five values; this spec is what keeps them honest.
 *
 * It asserts through the live catalog rather than a fixture, so a faculty
 * avatar added upstream without an entry in that map fails here.
 */

const STUDENT = { email: "student@case.edu", password: "student123" };

/** The account's five custom avatars, and how each voice reads. */
const FACULTY: Readonly<Record<string, "female" | "male">> = {
  "Jenny Hawkins": "female",
  "Scott Cowen": "male",
  "Richard Boyatsis": "male",
  "Michael Goldberg": "male",
  "John Paul Stephens": "male",
};

async function signIn(page: Page) {
  await page.goto("/login");
  const email = page.locator('input[type="email"]');
  const password = page.locator('input[type="password"]');
  // Assert the values survived: typing before the form hydrates gets silently
  // reset and submits an empty form.
  await expect(async () => {
    await email.fill(STUDENT.email);
    await password.fill(STUDENT.password);
    expect(await email.inputValue()).toBe(STUDENT.email);
    expect(await password.inputValue()).toBe(STUDENT.password);
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

test("every faculty voice carries a gender, and the vendor still wins", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  const catalog = await page.evaluate(
    `fetch("/api/interview/interviewers").then((r) => r.json())`,
  );
  const list = ((catalog as { interviewers?: unknown[] }).interviewers ?? []) as Array<{
    name: string;
    gender?: string;
    faculty?: boolean;
  }>;
  expect(list.length, "catalog came back empty").toBeGreaterThan(10);

  const faculty = list.filter((o) => o.faculty);
  expect(faculty.length, "expected the five custom faculty avatars").toBe(
    Object.keys(FACULTY).length,
  );
  for (const person of faculty) {
    const expected = FACULTY[person.name];
    expect(expected, `${person.name} is faculty but not in this spec's map`).toBeDefined();
    expect(person.gender, `${person.name}'s voice gender`).toBe(expected);
  }

  // The curated map fills a GAP; it must never restate or override a vendor
  // value, so no stock face may depend on it.
  const stockMissing = list.filter((o) => !o.faculty && !o.gender).map((o) => o.name);
  expect(stockMissing, "stock faces should carry a vendor gender").toEqual([]);
});

// The Voice filter was replaced on 2026-12-01 (product owner) by Men / Women
// sections, grouped by each stock face's voice gender. The faculty stay in
// their own section.
test("stock faces are grouped Men / Women by voice; no Voice filter", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const catalog = (await page.evaluate(
    `fetch("/api/interview/interviewers").then((r) => r.json())`,
  )) as { interviewers?: Array<{ name: string; gender?: string; faculty?: boolean; pickable?: boolean }> };
  const pickableStock = (catalog.interviewers ?? []).filter((o) => !o.faculty && o.pickable !== false);
  const expected = {
    male: pickableStock.filter((o) => o.gender === "male").map((o) => o.name).sort(),
    female: pickableStock.filter((o) => o.gender === "female").map((o) => o.name).sort(),
  };

  await page.goto("/practice/interviews/general");
  await expect(page.getByRole("heading", { name: "Choose your interviewer" })).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByText("Any voice")).toHaveCount(0);

  const namesIn = (id: string) =>
    page.evaluate((sid) => {
      const section = document.querySelector(`section[aria-labelledby="interviewer-group-${sid}"]`);
      return Array.from(section?.querySelectorAll("button[aria-pressed]") ?? []).map(
        (b) => (b.querySelector("h3, h4, p, span")?.textContent ?? b.textContent ?? "").trim(),
      );
    }, id);
  const text = async (id: string) =>
    (await page.locator(`section[aria-labelledby="interviewer-group-${id}"]`).innerText()).replace(/\s+/g, " ");

  await expect(page.locator("#interviewer-group-male")).toHaveText("Men");
  await expect(page.locator("#interviewer-group-female")).toHaveText("Women");
  const men = await text("male");
  const women = await text("female");
  for (const n of expected.male) {
    expect(men, `${n} (male voice) under Men`).toContain(n);
    expect(women, `${n} not under Women`).not.toContain(n);
  }
  for (const n of expected.female) {
    expect(women, `${n} (female voice) under Women`).toContain(n);
    expect(men, `${n} not under Men`).not.toContain(n);
  }
  expect((await namesIn("male")).length).toBe(expected.male.length);
  expect((await namesIn("female")).length).toBe(expected.female.length);
  const faculty = await text("faculty");
  for (const name of Object.keys(FACULTY)) expect(faculty).toContain(name);
});
