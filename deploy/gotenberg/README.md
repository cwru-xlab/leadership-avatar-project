# Gotenberg converter (Vercel container project)

Converts uploaded `.pptx` pitch decks to PDF for `app/api/practice/deck/upload`.
Hosting decision 2026-11-30: a separate Vercel project running a container
(see `.planning/phases/14-practice-pitches/14-DECK-HOSTING-PROPOSAL.md`).

**Status: not deployed.** Deploying needs the project owner's explicit go-ahead.

## One-time setup (owner)

1. Vercel → Add New Project → this repo → **Root Directory `deploy/gotenberg`**
   (framework: Other). Vercel detects `Dockerfile.vercel` and builds the image.
2. Project env (Production + Preview):
   - `PORT=3000`
   - `GOTENBERG_API_BASIC_AUTH_USERNAME=deck`
   - `GOTENBERG_API_BASIC_AUTH_PASSWORD=<long random secret>`
3. Turn Deployment Protection **off** for this project's production URL (the
   app calls it server-to-server; Basic auth is the gate), or keep it on and
   add a protection-bypass header in a later change.
4. App project env (Production + Preview), then redeploy the app:
   - `DECK_CONVERT_BACKEND=gotenberg`
   - `DECK_CONVERT_URL=https://<gotenberg-project>.vercel.app`
   - `DECK_CONVERT_USER=deck`
   - `DECK_CONVERT_TOKEN=<same secret>`

## Check it

```bash
curl -u deck:$SECRET https://<gotenberg-project>.vercel.app/health
curl -u deck:$SECRET -F files=@scripts/fixtures/spike-deck.pptx \
  https://<gotenberg-project>.vercel.app/forms/libreoffice/convert -o /tmp/out.pdf
```

Measure the cold start once: wait more than 5 minutes (the container scales to
zero), then time the convert call. It must stay well under 45 s.

## Local equivalent

```bash
docker build -f deploy/gotenberg/Dockerfile.vercel -t deck-gotenberg deploy/gotenberg
docker run --rm -p 3001:3000 -e PORT=3000 \
  -e GOTENBERG_API_BASIC_AUTH_USERNAME=deck -e GOTENBERG_API_BASIC_AUTH_PASSWORD=s3cret \
  deck-gotenberg
DECK_CONVERT_BACKEND=gotenberg DECK_CONVERT_URL=http://localhost:3001 \
  DECK_CONVERT_USER=deck DECK_CONVERT_TOKEN=s3cret npx next dev -p 3114
```
