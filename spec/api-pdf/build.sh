#!/bin/sh
# Builds ../API.pdf from apis.mjs + ../API.md. Needs node, chromium, pdftoppm (for previews).
set -e
cd "$(dirname "$0")"
node build.mjs
nice -n 19 chromium --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=../API.pdf "file://$PWD/api.html" 2>/dev/null
pdfinfo ../API.pdf | grep Pages
rm -rf preview; mkdir preview; nice -n 19 pdftoppm -r 60 -png ../API.pdf preview/p
