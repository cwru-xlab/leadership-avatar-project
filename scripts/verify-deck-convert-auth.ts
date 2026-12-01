/**
 * Issue #114: check lib/deck/pptx-convert.ts auth against a real Gotenberg
 * that enforces Basic auth (the only auth Gotenberg 8 has).
 *
 *   docker run --rm -p 3002:3000 \
 *     -e GOTENBERG_API_BASIC_AUTH_USERNAME=deck \
 *     -e GOTENBERG_API_BASIC_AUTH_PASSWORD=s3cret \
 *     gotenberg/gotenberg:8 gotenberg --api-enable-basic-auth
 *   npx tsx scripts/verify-deck-convert-auth.ts [http://localhost:3002]
 *
 * Exits non-zero if any expectation fails.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  convertPptxToPdf,
  isPptxConversionConfigured,
} from "../lib/deck/pptx-convert";

const url = process.argv[2] ?? "http://localhost:3002";
const deck = readFileSync(join(__dirname, "fixtures", "spike-deck.pptx"));
const KEYS = [
  "DECK_CONVERT_BACKEND",
  "DECK_CONVERT_URL",
  "DECK_CONVERT_TOKEN",
  "DECK_CONVERT_USER",
] as const;

async function check(
  label: string,
  env: Partial<Record<(typeof KEYS)[number], string>>,
  expect: { configured: boolean; outcome: "ok" | string },
): Promise<boolean> {
  for (const k of KEYS) delete process.env[k];
  Object.assign(process.env, env);
  const configured = isPptxConversionConfigured();
  const r = await convertPptxToPdf(deck);
  const outcome = r.ok ? "ok" : r.code;
  const pass = configured === expect.configured && outcome === expect.outcome;
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${label.padEnd(36)} configured=${configured} -> ${
      r.ok ? `ok (${r.pdf.length} B PDF)` : `${r.code}: ${r.detail.slice(0, 60)}`
    }`,
  );
  return pass;
}

async function main() {
  const base = { DECK_CONVERT_BACKEND: "gotenberg", DECK_CONVERT_URL: url };
  const results = [
    await check("nothing set", {}, { configured: false, outcome: "backend-unconfigured" }),
    await check("token only -> Bearer (Gotenberg 401s)", { ...base, DECK_CONVERT_TOKEN: "s3cret" }, { configured: true, outcome: "backend-error" }),
    await check("user + wrong token -> Basic", { ...base, DECK_CONVERT_USER: "deck", DECK_CONVERT_TOKEN: "nope" }, { configured: true, outcome: "backend-error" }),
    await check("user + token -> Basic", { ...base, DECK_CONVERT_USER: "deck", DECK_CONVERT_TOKEN: "s3cret" }, { configured: true, outcome: "ok" }),
  ];
  if (results.some((ok) => !ok)) process.exit(1);
}

main();
