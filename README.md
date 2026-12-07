# Clipeeze

AI video and image studio. Bring your own Runware key: every visitor's key stays
in their browser and is passed to Runware per request. The server never stores
or logs it, and the app adds no fees.

Models: Seedance 2.5 / 2.0, Veo 3.1, Kling 4.0 / 3.0, Wan 3.0, MiniMax, Grok Imagine,
PixVerse, LTX, Ray, Nano Banana, Seedream, GPT Image, FLUX, Ideogram, Recraft, Qwen and more.
Each request is validated against the model's official Runware JSON schema before it is sent.

## Run

    npm ci && npm --prefix web ci
    npm run build
    npm start        # http://localhost:3000

Dev: `npm start` plus `npm --prefix web run dev`.

## Models

`scripts/build-catalog.mjs` builds `server/models.json` and `web/src/data/catalog.json`
from Runware's model schemas (`scripts/runware-contracts.json`, taken from the MIT-licensed
Open Higgsfield project). Edit the VIDEO / IMAGE lists there and run `npm run catalog`.
