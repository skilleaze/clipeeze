# Clipeazy

AI video and image studio that costs as little as possible.

Live: https://clipeeze-production.up.railway.app

## Ways to generate, cheapest first

| Option | Cost | What you need |
|---|---|---|
| **Free Flash** (Pollinations) | Free | Nothing. Small watermark, about one image per 45 s, max 768 px |
| **FLUX Schnell Free** (Cloudflare Workers AI) | Free daily allowance (10,000 neurons/day) | A free Cloudflare account ID + Workers AI API token |
| **My Mac** (Draw Things) | Free, unlimited | Clipeazy running on your Mac (see below) |
| **Budget models** (Runware) | P-Image ~$0.003–0.004/image, P-Video from $0.005/s, Seedance 1.0 Pro Fast ~$0.01/s | Runware API key ($2 free credit with a business email) |
| **Google AI** (Google AI Studio key) | Billed by Google at Google's prices | Gemini API key with billing on: Nano Banana 2.1 / 2 / Lite / Pro / original, Gemini Omni 1.1 Flash video |
| **Premium models** (Runware) | Seedance 2.5, Veo 3.1, Kling, Nano Banana… at API prices | Runware API key |

Every key stays in the visitor's browser and is passed to the provider per request.
The server never stores or logs keys and adds no fees. The studio shows an estimated
price before each generation and the real cost afterwards.

Free models sit in the main model list (use the **Free** filter); the **Google AI** switch shows Google AI Studio models.

Money-saving features: Free/Budget/Premium filters, "Cheapest first" sorting,
Draft mode (P-Video, P-Video 2, Seedance 2.5), and "Animate" to turn a free image into a video.

## Design tab (Claude)

With an Anthropic API key, the **Design** tab offers:
- **Poster & graphics**: Claude writes the design as HTML; the server renders a sharp PNG (4:5, 1:1, 9:16, 16:9, 3:4, A4).
- **Motion graphics**: CSS/Web-Animations scenes rendered frame-by-frame to MP4 (5–20 s).
- **Edit my video**: upload up to 8 clips; Claude reviews sampled frames and writes an edit plan
  (cuts, order, speed, aspect with crop or blurred background, titles, logo, fades), rendered with ffmpeg.
Follow-up messages revise the design. The server needs Chromium and ffmpeg (installed in the Dockerfile).

## Free local images on your Mac

1. Install **Draw Things** (free, Mac App Store) and download a model inside it,
   e.g. FLUX.1 [schnell] or Z-Image Turbo.
2. In Draw Things settings, turn on the **HTTP API server** (port 7860).
3. Install Node.js LTS from nodejs.org.
4. Double-click `start-on-mac.command` in this folder. Clipeazy opens at
   http://localhost:3000 with a **My Mac (Draw Things)** model that costs nothing.

## Run / develop

    npm ci && npm --prefix web ci
    npm run build
    npm start                      # http://localhost:3000
    DRAWTHINGS_URL=http://127.0.0.1:7860 npm start   # with local engine

## Models

`scripts/build-catalog.mjs` builds `server/models.json` and `web/src/data/catalog.json`
from Runware's model schemas (`scripts/runware-contracts.json`, from the MIT-licensed
Open Higgsfield project, see `scripts/OPEN-HIGGSFIELD-LICENSE`) and Runware's published
prices (`scripts/runware-pricing.json`). Edit the VIDEO / IMAGE lists and run `npm run catalog`.
Every request is validated against the model's official schema before it is sent.

## Partner apps (Posteeze)

Set `PARTNER_KEYS="posteeze:<long random secret>"`. A request with the header
`X-Partner-Key: <secret>` uses every studio API (generate, task, design, edit, audio,
avatar) without a Clipeazy wallet: the partner charges its own customers. Each partner
call is logged as a `partnerUsage` line with its provider cost. Partner calls skip the
per-IP rate limits. `POST /api/avatar/voice-from-video {videoId, consent: true}` clones the
voice of the person in an uploaded video.

## Sketcheaze (architecture app, same server)

`sketch/` is a second front end for architects: upload a rough sketch and Claude draws a measured
2D plan (walls, doors, windows, room areas, dimension chains, A3 title block), which becomes a 3D
model you can orbit or walk through. Changes are made by asking (text, reference photos or video).
Downloads: PDF (all floors), DXF (AutoCAD, metres, layered), DAE (SketchUp: File → Import), GLB, SVG, JSON.

- Everything is drawn from one building model (`sketch/src/model.ts`); Claude returns that model
  through a forced tool call in `server/sketch.mjs` (`POST /api/sketch/ai`, then poll `GET /api/sketch/ai/:id`).
- Billing, sign-in and credits are the shared Clipeazy wallet. Set `ANTHROPIC_API_KEY_BACKUP` for a second key: any Claude call whose main key is rejected, out of credit or rate-limited is retried once with it (admins can check both at `/api/billing/admin/anthropic`). Sketch → plan uses `SKETCH_MODEL_CREATE`
  (default claude-opus-5-5); edits use `SKETCH_MODEL_EDIT` (default claude-sonnet-5-5).
- Served on the hosts in `SKETCH_HOSTS` (default `sketcheaze.com,www.sketcheaze.com`) and at `/sketch/` on any host.
  Add the domain to Supabase Auth redirect URLs. Payments started there return there (`EXTRA_PUBLIC_URLS`).

    npm --prefix sketch ci && npm --prefix sketch run build   # then npm start, open /sketch/
