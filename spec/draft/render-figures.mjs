#!/usr/bin/env node
/**
 * render-figures.mjs — regenerate spec.md + figures/figNN.png from the
 * working-draft markdown. Run from spec/draft:
 *
 *   node render-figures.mjs
 *
 * Needs `chromium` and `convert` (ImageMagick) on PATH. Each
 * `<div class="fig">…</div>` block in the draft is rendered on its own
 * with style.css, screenshotted at 2x and trimmed to the figure border,
 * so GitHub can show it as an image. spec.md is the same text with the
 * figure divs replaced by those images and the HTML tags the draft uses
 * (.key/.warn/.sub/.tag/.cap) rewritten as plain markdown.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MD = join(here, 'ad4m-in-agent-centric-trees-working-draft-2.md');
const CSS = join(here, 'style.css');
const OUT_MD = join(here, 'spec.md');
const FIGS = join(here, 'figures');
const TMP = join(here, '.fig-tmp');
const WIDTH = 720;          // layout px — roughly the A4 text column the PDF uses
const SCALE = 2;            // device scale factor for a crisper PNG

const src = readFileSync(MD, 'utf8');
const css = readFileSync(CSS, 'utf8');

// ---- 1. extract the <div class="fig"> blocks (balanced divs) ----
const figs = [];
{
  let i = 0;
  for (;;) {
    const start = src.indexOf('<div class="fig">', i);
    if (start < 0) break;
    const re = /<div|<\/div>/g;
    re.lastIndex = start;
    let depth = 0, end = -1, m;
    while ((m = re.exec(src)) !== null) {
      if (m[0] === '<div') depth++; else depth--;
      if (depth === 0) { end = re.lastIndex; break; }
    }
    if (end < 0) throw new Error('unbalanced <div> in figure at ' + start);
    figs.push({ start, end, html: src.slice(start, end) });
    i = end;
  }
}

const stripTags = s => s
  .replace(/<br\s*\/?>/g, ' ')
  .replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

for (const [i, f] of figs.entries()) {
  const cap = f.html.match(/<div class="cap">([\s\S]*?)<\/div>\s*<\/div>\s*$/)
    ?? f.html.match(/<div class="cap">([\s\S]*?)<\/div>/);
  f.capText = cap ? stripTags(cap[1]) : '';
  const n = f.capText.match(/^Figure\s+(\d+)/);
  f.num = n ? Number(n[1]) : i + 1;
}
console.log(`figures: ${figs.length}`);

// ---- 2. render each figure to figures/figNN.png ----
mkdirSync(FIGS, { recursive: true });
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const page = (inner, extra = '') =>
  `<html><head><meta charset=utf-8><style>${css}\nbody{margin:0}.fig{margin:0}</style></head>` +
  `<body>${inner}${extra}</body></html>`;

const chromium = (args) =>
  execFileSync('chromium', ['--headless', '--no-sandbox', '--disable-gpu', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

for (const f of figs) {
  const name = `fig${String(f.num).padStart(2, '0')}`;
  // measure: a script swaps the body for "WxH"
  const probe = page(f.html,
    `<script>window.addEventListener('load',()=>{` +
    `const r=document.querySelector('.fig').getBoundingClientRect();` +
    `document.body.innerHTML='<div id=sz>'+Math.ceil(r.width)+'x'+Math.ceil(r.height)+'</div>';});</script>`);
  const pf = join(TMP, `${name}-probe.html`);
  writeFileSync(pf, probe);
  const dom = chromium(['--virtual-time-budget=5000', '--dump-dom',
    `--window-size=${WIDTH},2000`, `file://${pf}`]);
  const sz = dom.match(/id="?sz"?>(\d+)x(\d+)</);
  if (!sz) throw new Error(`no size for ${name}`);
  const w = Math.max(Number(sz[1]), 1), h = Number(sz[2]);

  const hf = join(TMP, `${name}.html`);
  writeFileSync(hf, page(f.html));
  const shot = join(TMP, `${name}.png`);
  chromium(['--screenshot=' + shot, '--hide-scrollbars',
    `--force-device-scale-factor=${SCALE}`,
    `--window-size=${w},${h}`, `file://${hf}`]);
  execFileSync('magick', [shot, '-trim', '+repage', join(FIGS, `${name}.png`)]);
  console.log(`${name}.png  ${w}x${h}`);
}
rmSync(TMP, { recursive: true, force: true });

// ---- 3. spec.md: same text, figures as images, tags as markdown ----
let out = src;
for (const f of figs) {
  const img = `![Figure ${f.num}](figures/fig${String(f.num).padStart(2, '0')}.png)`;
  const cap = f.capText ? `\n\n*${f.capText}*` : '';
  out = out.replace(f.html, img + cap);
}
// .key -> blockquote, .warn -> blockquote, .sub -> italic line
out = out.replace(/<div class="key">([\s\S]*?)<\/div>/g, (_, c) => `> **${c.trim()}**`);
out = out.replace(/<div class="warn">([\s\S]*?)<\/div>/g, (_, c) =>
  c.trim().split('\n').map(l => `> ${l}`).join('\n'));
out = out.replace(/<div class="sub">([\s\S]*?)<\/div>/g, (_, c) => `*${c.trim()}*`);
// .tag pills -> bold text
out = out.replace(/<span class="tag [a-z]+">([\s\S]*?)<\/span>/g, (_, c) => `**${c.trim()}**`);
// inline html the draft uses outside figures
out = out.replace(/<b>([\s\S]*?)<\/b>/g, '**$1**');
out = out.replace(/<code>([\s\S]*?)<\/code>/g, '`$1`');
// unescape entities inside fenced code blocks (GitHub shows them literally)
out = out.replace(/```[\s\S]*?```/g, block =>
  block.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));

writeFileSync(OUT_MD, out);
const left = out.match(/<(div|span|b|small|code|br|table|tr|td|th)[ >]/g);
console.log(`spec.md written (${out.length} chars); leftover html tags: ${left ? left.length : 0}`);
