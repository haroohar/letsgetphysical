# letsgetphysical: print from chat

A ChatGPT plugin (a remote MCP server with an inline widget) that turns an image made in ChatGPT into a framed print. See the PRD and technical design for the full plan.

**Test environment only.** The server starts in test mode and refuses to start if a live key is configured. No real orders are placed and no money moves.

## Live now: print inbox

The deployed server is deliberately minimal. It has one tool, `send_image_for_print`, which takes an image (a ChatGPT file, or an https link from any other MCP client) plus an optional note, and saves it to the "Print requests" folder in Google Drive. It runs no quality checks, takes no payment and places no orders.

| Part | Where |
| --- | --- |
| Tool | `src/inbox/server.ts` |
| HTTP handler (stateless, JSON responses) | `src/inbox/handler.ts`, `api/mcp.js` on Vercel |
| Drive | `drive-bridge/Code.gs`: a Google Apps Script web app that runs as the folder owner. The server posts each image to it with a shared secret |
| Access | The connector URL ends in a secret: `/mcp/<INBOX_ACCESS_TOKEN>`. Anyone with the URL can send images; change the token to cut access |

Environment variables (Vercel): `INBOX_ACCESS_TOKEN`, `DRIVE_BRIDGE_URL`, `DRIVE_BRIDGE_SECRET`. To run locally:

```bash
INBOX_ACCESS_TOKEN=dev DRIVE_BRIDGE_URL=... DRIVE_BRIDGE_SECRET=... npm run dev:inbox
```

The quality gate below is built but not connected to the deployed server yet.

## Status: phase 2 (quality gate)

| Stage | What runs |
| --- | --- |
| 1. Intake (`src/intake.ts`) | Download right away, PNG/JPEG/WebP only, 25 MB, no animation, convert to 8-bit sRGB PNG, apply EXIF orientation and strip metadata, record any C2PA provenance record (never a reason to refuse) |
| 2. Metrics (`worker/`, Python + OpenCV) | Edge-only blur score on the sharpest quarter of tiles, JPEG blockiness, noise, letterbox bars, transparency, near-blank. Raw numbers only |
| 3. Semantic review (`src/semantic.ts`) | OpenAI Moderation plus a vision model (default `gpt-5.5`) with a strict JSON schema, on the full image and 4 or 9 zoomed tiles: watermark, signature, logo, real person, character, text and misspellings, AI defects, screenshot, subject cut off |
| Verdict (`src/quality.ts`) | Pure `decide()`: policy → `reject`, quality → `fix_needed` with a regeneration prompt, size or crop limits → `pass_with_limits`. Cheap stages run first, and a technical failure stops the gate before the paid review |
| 4. Upscale and re-check | Phase 3 |

Every reason an image can be refused, size-limited or warned about is listed in `src/reasons.ts`, which the gate reads its messages from. A readable version is in [docs/rejection-reasons.md](docs/rejection-reasons.md); regenerate it with `npm run docs:reasons` (a test fails if it's stale). All thresholds live in `src/thresholds.ts`. Every verdict stores each stage's raw output and the versions used (thresholds, metrics, models), so decisions can be re-run.

Refusing is the default. If the worker or OpenAI can't be reached, `prepare_print` returns an error and asks the user to retry. It never passes an unchecked image. Without `OPENAI_API_KEY`, test mode skips the semantic checks and lists them under `checks_skipped` in every result. Live mode won't start without the key.

Letterboxed images get `fix_needed` plus an `alternative`: the same image with the bars trimmed, checked by the full gate and ready to preview.

### Calibration

```bash
npm run calibrate:generate
```

```bash
npm run worker
```

```bash
WORKER_URL=http://127.0.0.1:8788 npm run calibrate
```

The generator writes a seeded synthetic set of 133 images: 52 good, 64 bad, 17 borderline. It covers resolution, blur, upscaled-small images, JPEG compression, letterbox bars, transparency and blank images. CI generates it and runs it on every push. The run fails if any bad image passes, or if 5% or more of the good images are rejected. Current result: 0 of 64 bad images passed, 0 of 52 good images were rejected.

The synthetic set can't stand in for real ChatGPT images, and it has no semantic cases. Add those to `calibration/real/` (see its README) and set the `OPENAI_API_KEY` repository secret so CI runs them.

| Part | Still stubbed |
| --- | --- |
| Previews | Upscaling, room-photo mockups, Prodigi quotes and the draggable crop (phase 3) |
| Orders | Stripe and Prodigi (phase 4) |
| Storage | Postgres and R2 (data is held in memory) |
| Access | OAuth |

## Run it

```bash
npm install
```

```bash
python3 -m venv .venv && .venv/bin/pip install -r worker/requirements.txt
```

```bash
PATH=.venv/bin:$PATH npm run worker
```

```bash
npm run dev
```

The MCP endpoint is `http://localhost:8787/mcp`. To connect ChatGPT in developer mode, expose it over HTTPS (for example with a tunnel), set `PUBLIC_BASE_URL` to that HTTPS origin so mockup links work, and add `<origin>/mcp` as a connector.

```bash
npm test
```

## Layout

```
src/config.ts      environment gate (test by default, key/mode checks at startup)
src/catalog.ts     v1 sizes and frames (placeholder SKUs and prices)
src/resolution.ts  resolution rule
src/intake.ts      download and intake checks
src/thresholds.ts  every quality threshold, versioned
src/metrics.ts     client for the metrics worker
src/semantic.ts    moderation and vision review
src/quality.ts     verdict logic and gate orchestration
src/mockup.ts      crop maths and framed mockup
src/store.ts       in-memory store shaped like the Postgres data model
src/mcp.ts         tools and widget resource
src/app.ts         HTTP routes
widget/print.html  inline widget
worker/            Python metrics worker (FastAPI + OpenCV)
calibration/       calibration set generator, runner and real-image labels
```
