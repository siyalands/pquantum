#!/bin/sh
# Rebuild every SVG and PNG of the brand set from the Python sources in this folder.
# Needs python3 with fonttools (used only to outline the wordmark) and Google Chrome (PNG export).
#   python3 -m venv /tmp/pq-brand-venv && /tmp/pq-brand-venv/bin/pip install fonttools
#   PY=/tmp/pq-brand-venv/bin/python brand/tools/build.sh
set -e
cd "$(dirname "$0")"
PY="${PY:-python3}"
"$PY" directions.py
"$PY" logos.py
"$PY" sheets.py      # also runs x_assets.py
rm -rf __pycache__
