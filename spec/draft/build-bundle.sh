#!/bin/sh
# Builds sdna-bundle.pdf from sdna-bundle.md with the draft's style.css. Needs npx (marked), chromium, pdftoppm.
set -e
cd "$(dirname "$0")"
D=sdna-bundle
nice -n 19 npx -y marked --gfm -i $D.md -o $D.body.html
{ echo '<html><head><meta charset=utf-8><link rel=stylesheet href=style.css></head><body>'; cat $D.body.html; echo '</body></html>'; } > $D.html
nice -n 19 chromium --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=$D.pdf "file://$PWD/$D.html" 2>/dev/null
rm -f $D.body.html $D.html
pdfinfo $D.pdf | grep Pages
rm -f bpv-*.png; nice -n 19 pdftoppm -r 50 -png $D.pdf bpv
