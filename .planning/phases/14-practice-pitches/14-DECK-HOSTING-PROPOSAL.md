# Gotenberg hosting proposal (issue #114)

**Date:** 2026-11-30 · **Decision (user, 2026-11-30):** A, Vercel container in its own project (scaffold: `deploy/gotenberg/`). **Not deployed yet**; deploying needs the user's explicit go-ahead.

**Code follow-ups the user chose, done on `loop/issue-114-pptx`:** Basic auth in the adapter (`DECK_CONVERT_USER`), chunked uploads for decks over 4 MB (gap 2 below is fixed without touching S3 CORS), a specific message for Vercel's 413, and PDF-only copy while no converter is configured.

## Why .pptx fails today (evidence)

- Neither `.env.local` nor Vercel sets `DECK_CONVERT_BACKEND` / `DECK_CONVERT_URL` (confirmed by the user).
- `convertPptxToPdf` returns `backend-unconfigured`. The route answers **502**, and the student sees "PowerPoint decks can't be processed right now." Reproduced with Playwright (`e2e/deck-pptx-upload.spec.ts`, `DECK_E2E_EXPECT=unconfigured`).
- No other step fails locally. Magic-byte detection, text extraction, the rasterizer and S3 persistence all work: with Gotenberg running locally (`docker run -p 3001:3000 gotenberg/gotenberg:8`), uploads return 201 for a 2-slide fixture (2.5 s) and for a 20-slide synthetic deck with charts, a table, shapes and an image (5.7–7.2 s end to end). Gotenberg alone takes about 2 s.
- Fidelity: LibreOffice uses metric-compatible font substitutes (Calibri→Carlito, Georgia→Gelasio, Arial→Liberation Sans). Ligatures, accents, charts and tables all render correctly.

## Gaps that apply wherever Gotenberg is hosted

1. **Auth mismatch.** The code sends `Authorization: Bearer $DECK_CONVERT_TOKEN`. Gotenberg 8 does not check Bearer tokens. It supports only HTTP Basic auth (`--api-enable-basic-auth` + `GOTENBERG_API_BASIC_AUTH_USERNAME/PASSWORD`). Tested: a Bearer header gets 401 and Basic gets 200. Fix it one of two ways:
   - (a) a small code change so the adapter sends Basic auth (recommended, no extra moving parts), or
   - (b) put a reverse proxy (e.g. Caddy) in front that checks the Bearer token.
2. **Vercel's 4.5 MB request-body cap.** It also hits PDFs, but real .pptx decks with photos are often bigger. The UI promises "up to 25 MB". On Vercel, anything over 4.5 MB gets a `413 FUNCTION_PAYLOAD_TOO_LARGE` before the route runs, and the student sees the generic "That deck could not be uploaded." The proper fix is a direct browser→S3 presigned upload, with the route reading the deck from S3. That is separate work from hosting.
3. **Duration is fine.** The route exports `maxDuration = 120`, and code config beats the `vercel.json` 60 s glob. The 45 s `DECK_CONVERT_TIMEOUT_MS` leaves room for cold start + conversion + rasterize.

## Options

Costs are rough for low volume (a class's worth of decks per week). Check current pricing before committing.

| | A. Vercel container (separate project) | B. Google Cloud Run | C. Fly.io Machines | D. Existing AWS Lightsail host (the 2026-10-04 plan) |
|---|---|---|---|---|
| Setup | New Vercel project whose only file is `Dockerfile.vercel` (`FROM gotenberg/gotenberg:8`, `PORT=3000`) | Deploy the public image and set min instances | `fly launch` with the image, auto-stop/auto-start | `docker run` on the box, plus Caddy for TLS |
| Cost | Active-CPU pricing, about 2 s of CPU per deck: likely within Pro usage, a few $/mo at most | Free tier likely covers scale-to-zero. About $10–20/mo if kept warm (min instances = 1) | Pennies when auto-stopped. About $10–12/mo always-on (2 GB) | $0 extra if the box has about 1–2 GB of free RAM |
| Cold start vs 45 s | Scales to zero after 5 min idle. Boot is about 1 s, plus pulling the ~700 MB image: unmeasured, probably 5–15 s | Similar (scale-to-zero), or none with min instances = 1 | Machine start ~1–3 s plus boot ~1 s | None (always on) |
| Auth | Gotenberg Basic auth (needs gap 1a) | Basic auth, or IAM (needs Google ID tokens from Vercel: more work) | Basic auth | Basic auth or Caddy Bearer check |
| Body limits | **4.5 MB on both the request and the converted-PDF response.** A photo-heavy PDF can exceed it | 32 MB | No practical limit | No practical limit |
| Data / vendors | Same vendor and bill as the app, no new data processor | New GCP project and billing | New vendor account and card | Stays on infra the team already runs |
| Ops effort | Lowest (git push, no patching) | Low–medium | Low | Medium (patching, TLS, it shares the box with Postgres) |

## Recommendation

**A. Vercel container in its own project, with Gotenberg Basic auth (code fix 1a).** It needs no new vendor, account or bill. Student decks stay with the processor that already handles the app. It scales to zero, and there is nothing to patch. Before sign-off, measure the cold start right after a 5-minute idle.

If the 4.5 MB response cap or the cold start turns out to be a problem, fall back to **B. Cloud Run** (32 MB limit, optional warm instance).

**D** keeps the original decision. It is the cheapest and has no cold start, but it puts a public conversion service on the same box as the team's Postgres.

Whichever you pick, the env to set (Vercel Production + Preview, and `.env.local` for local work against it) is:

```
DECK_CONVERT_BACKEND=gotenberg
DECK_CONVERT_URL=https://<gotenberg-host>
DECK_CONVERT_TOKEN=<secret>   # sent as Basic auth once 1a lands
```
