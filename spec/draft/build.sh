#!/bin/sh
D=ad4m-in-agent-centric-trees-working-draft-2
cat parts/p0.md parts/p3.md parts/p4.md parts/p6.md parts/p7.md parts/p8.md parts/p9.md > $D.md
nice -n 19 npx -y marked --gfm -i $D.md -o body.html
{ echo '<html><head><meta charset=utf-8><link rel=stylesheet href=style.css></head><body>'; cat body.html; echo '</body></html>'; } > doc.html
nice -n 19 chromium --headless --no-sandbox --disable-gpu --no-pdf-header-footer --print-to-pdf=$D.pdf file://$PWD/doc.html 2>/dev/null
pdfinfo $D.pdf | grep Pages
rm -f pv-*.png; nice -n 19 pdftoppm -r 50 -png $D.pdf pv
