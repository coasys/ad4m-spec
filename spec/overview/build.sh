#!/bin/sh
# Builds overview.pdf from overview.md. Needs npx (marked), chromium, pdftoppm.
# Figures: sdna-*.svg are copied from the Social DNA bundle draft; the other
# diagrams are HTML blocks inside overview.md, styled by overview.css.
set -e
cd "$(dirname "$0")"
D=overview
nice -n 19 npx -y marked --gfm -i $D.md -o $D.body.html
{ echo '<html><head><meta charset=utf-8><link rel=stylesheet href=overview.css></head><body>'; cat $D.body.html; echo '</body></html>'; } > $D.html
nice -n 19 chromium --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=$D.pdf "file://$PWD/$D.html" 2>/dev/null
rm -f $D.body.html $D.html
pdfinfo $D.pdf | grep Pages
rm -rf preview; mkdir preview; nice -n 19 pdftoppm -r 60 -png $D.pdf preview/p
