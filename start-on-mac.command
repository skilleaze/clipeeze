#!/bin/bash
# Double-click to run Clipeeze on your Mac with free local image generation
# through Draw Things (turn on its HTTP API server first).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is needed. Opening nodejs.org — install the LTS version, then double-click this file again."
  open https://nodejs.org; exit 1
fi
[ -d node_modules ] || npm ci
[ -d web/node_modules ] || npm --prefix web ci
[ -f web/dist/index.html ] || npm run build
export DRAWTHINGS_URL="${DRAWTHINGS_URL:-http://127.0.0.1:7860}"
export HOST=127.0.0.1 PORT="${PORT:-3000}"
(sleep 2; open "http://localhost:$PORT") &
echo "Clipeeze is running at http://localhost:$PORT — close this window to stop it."
node server/index.mjs
