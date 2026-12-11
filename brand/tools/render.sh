#!/bin/sh
# Export one SVG to a PNG of the same name with headless Chrome. Installs nothing.
# usage: brand/tools/render.sh path/to/file.svg WIDTH HEIGHT
set -e
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
SVG="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size="$2,$3" --virtual-time-budget=3000 --allow-file-access-from-files \
  --screenshot="${SVG%.svg}.png" "file://$SVG" >/dev/null 2>&1
echo "${SVG%.svg}.png"
