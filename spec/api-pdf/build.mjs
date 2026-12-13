// Builds api.html (then build.sh prints it to ../API.pdf).
// Data: apis.mjs (explanations, trees) + ../API.md (patterns, status lines).
import fs from 'node:fs';
import { APIS } from './apis.mjs';

const md = fs.readFileSync(new URL('../API.md', import.meta.url), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---- section data from API.md ----
function section(id) {
  const re = new RegExp('^### ' + id.replace('.', '\\.') + ' (.*)$', 'm');
  const m = md.match(re);
  const rest = md.slice(m.index + m[0].length);
  const end = rest.search(/^(### |## |---)/m);
  const body = end < 0 ? rest : rest.slice(0, end);
  const raw = body.split('\n')[1] || '';
  const status = raw.replace(/\[(§[^\]]+)\]\([^)]+\)/g, '$1').replace(/`/g, '');
  const code = (body.match(/```\n([\s\S]*?)```/) || [, ''])[1].trimEnd();
  return { title: m[1], status: /^[[(]/.test(raw) ? status : '', code };
}

// ---- overview map ----
const C = { agent: '#3d6fd1', language: '#2c9a6a', perspective: '#c9762b', base: '#6b5bb8' };
const BG = { agent: '#eef3ff', language: '#ecf8f2', perspective: '#fff5ea', base: '#f3f0ff' };
function layout() {
  const pos = {};
  const col = (area, x, w) => APIS.filter((a) => a.area === area).forEach((a, i) => (pos[a.key] = { x, y: 112 + i * 54, w, h: 42 }));
  col('agent', 30, 260); col('language', 370, 260);
  const p = APIS.filter((a) => a.area === 'perspective' && a.key !== 'kinds');
  p.forEach((a, i) => (pos[a.key] = { x: 680 + (i % 2) * 152, y: 168 + Math.floor(i / 2) * 49, w: 144, h: 40 }));
  APIS.filter((a) => a.area === 'base').forEach((a, i) => (pos[a.key] = { x: 24 + i * 194, y: 548, w: 180, h: 46 }));
  return pos;
}
const POS = layout();
function map(hl) {
  const hA = hl && APIS.find((a) => a.key === hl).area;
  let s = `<svg viewBox="0 0 1000 640" xmlns="http://www.w3.org/2000/svg" font-family="Inter, DejaVu Sans, sans-serif">`;
  s += `<defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="#7a869e"/></marker></defs>`;
  const box = (area, x, w, title, sub) => {
    const on = hA === area;
    s += `<rect x="${x}" y="50" width="${w}" height="420" rx="16" fill="${BG[area]}" stroke="${C[area]}" stroke-width="${on ? 5 : 2}"/>`;
    s += `<text x="${x + w / 2}" y="80" text-anchor="middle" font-size="21" font-weight="700" fill="${C[area]}">${title}</text>`;
    s += `<text x="${x + w / 2}" y="100" text-anchor="middle" font-size="13" fill="#5b6b88">${sub}</text>`;
  };
  box('agent', 10, 300, 'AGENT', 'a DID · home scope · public scope');
  box('language', 350, 300, 'LANGUAGE', 'resolver · carrier · mount');
  box('perspective', 660, 330, 'PERSPECTIVE', 'statements + social DNA');
  // relations
  s += `<path d="M160,50 C160,8 825,8 825,50" fill="none" stroke="#7a869e" stroke-width="2" marker-end="url(#ar)"/>`;
  s += `<rect x="440" y="8" width="120" height="22" rx="11" fill="#fff"/><text x="500" y="24" text-anchor="middle" font-size="13" fill="#5b6b88">holds</text>`;
  s += `<line x1="311" y1="260" x2="347" y2="260" stroke="#7a869e" stroke-width="2" marker-end="url(#ar)"/>`;
  s += `<line x1="651" y1="260" x2="657" y2="260" stroke="#7a869e" stroke-width="2"/><line x1="651" y1="260" x2="658" y2="260" stroke="#7a869e" stroke-width="2" marker-end="url(#ar)"/>`;
  s += `<text x="330" y="250" text-anchor="middle" font-size="10" fill="#5b6b88">uses</text><text x="655" y="250" text-anchor="middle" font-size="10" fill="#5b6b88">carries</text>`;
  // kinds
  const kOn = hl === 'kinds';
  [['local', 674], ['neighbourhood', 770], ['social organism', 880]].forEach(([t, x], i) => {
    const w = [90, 104, 100][i];
    s += `<rect x="${x}" y="114" width="${w}" height="36" rx="18" fill="${kOn ? C.perspective : '#fff'}" stroke="${C.perspective}" stroke-width="1.5" ${i === 2 ? 'stroke-dasharray="5 3"' : ''}/>`;
    s += `<text x="${x + w / 2}" y="137" text-anchor="middle" font-size="12" fill="${kOn ? '#fff' : '#1d2a44'}">${t}</text>`;
  });
  s += `<text x="825" y="161" text-anchor="middle" font-size="10" fill="#8a94a8">3.0 kinds — one receptor, three sizes</text>`;
  // base
  const bOn = hA === 'base';
  s += `<rect x="10" y="490" width="980" height="140" rx="16" fill="${BG.base}" stroke="${C.base}" stroke-width="${bOn ? 5 : 2}"/>`;
  s += `<text x="500" y="522" text-anchor="middle" font-size="19" font-weight="700" fill="${C.base}">SHARED BASE <tspan font-size="13" font-weight="400" fill="#5b6b88">— used by all three receptors</tspan></text>`;
  for (const a of APIS) {
    if (a.key === 'kinds') continue;
    const p = POS[a.key], on = a.key === hl, col = C[a.area];
    const design = sectionCache[a.id].status.startsWith('(design only');
    s += `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="9" fill="${on ? col : '#fff'}" stroke="${col}" stroke-width="${on ? 3 : 1.4}" ${design ? 'stroke-dasharray="6 4"' : ''}/>`;
    const fs = a.area === 'perspective' ? 14 : 15;
    s += `<text x="${p.x + p.w / 2}" y="${p.y + p.h / 2 + 5}" text-anchor="middle" font-size="${fs}" fill="${on ? '#fff' : '#1d2a44'}"><tspan font-weight="700" fill="${on ? '#fff' : col}">${a.id}</tspan> ${esc(a.short)}</text>`;
    if (on) s += `<circle cx="${p.x + p.w - 2}" cy="${p.y + 2}" r="9" fill="#e0453a" stroke="#fff" stroke-width="2"/>`;
  }
  return s + '</svg>';
}
const sectionCache = Object.fromEntries(APIS.map((a) => [a.id, section(a.id)]));

// ---- tree drawing: outline layout, sized to content ----
function treeSvg(t, color) {
  const rows = [];
  const walk = (n, d, parent) => {
    const [label, kids] = Array.isArray(n) ? [n[0], n.slice(1)] : [n, []];
    const idx = rows.length;
    rows.push({ label, d, parent });
    kids.forEach((k) => walk(k, d + 1, idx));
  };
  walk(t, 0, -1);
  const RH = 28, IN = 26, CW = 7.3;
  let W = 0, s = '';
  rows.forEach((r, i) => {
    r.x = 4 + r.d * IN; r.y = 4 + i * RH; r.w = r.label.length * CW + 16;
    W = Math.max(W, r.x + r.w + 4);
  });
  rows.forEach((r) => {
    if (r.parent < 0) return;
    const p = rows[r.parent];
    s += `<path d="M${p.x + 12},${p.y + 22} V${r.y + 11} H${r.x}" fill="none" stroke="#9aa6bd" stroke-width="1.4"/>`;
  });
  rows.forEach((r) => {
    const root = r.d === 0;
    s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="22" rx="5" fill="${root ? color : '#fff'}" stroke="${color}" stroke-width="1.3"/>`;
    s += `<text x="${r.x + 8}" y="${r.y + 15.5}" font-size="12" font-family="DejaVu Sans Mono, monospace" fill="${root ? '#fff' : '#1d2a44'}">${esc(r.label)}</text>`;
  });
  const H = rows.length * RH + 6;
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" style="max-width:100%;height:auto" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
}

// ---- pages ----
const AREA = { base: 'Shared base', agent: 'Agent', language: 'Language', perspective: 'Perspective' };
let html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="api.css"></head><body>`;
html += `<section class="cover"><h1>AD4M API — map and reference</h1>
<p class="sub">The whole API surface of the AD4M spec, by receptor. Text source: <b>spec/API.md</b> (patterns, refusals and every “diverges” note live there).</p>
<div class="bigmap">${map(null)}</div>
<div class="legend">
<span><i style="background:${C.agent}"></i>Agent — who you are: a DID with a home scope and a public scope.</span>
<span><i style="background:${C.language}"></i>Language — resolves addresses, carries trees between peers, can store a shape.</span>
<span><i style="background:${C.perspective}"></i>Perspective — holds statements and runs social DNA; local, neighbourhood or social organism.</span>
<span><i style="background:${C.base}"></i>Shared base — trees, provenance, Semtrex, the five signals and refusals, used everywhere.</span>
<span><i class="dash"></i>Dashed outline = design only (no code yet). Every following page shows one API on this map.</span>
</div></section>`;
for (const a of APIS) {
  const sec = sectionCache[a.id], col = C[a.area];
  html += `<section class="api" style="--c:${col}">
<div class="head"><div class="ht"><div class="crumb" style="color:${col}">${AREA[a.area]}</div>
<h2><span>${a.id}</span> ${esc(sec.title)}</h2>
<div class="status">${esc(sec.status || 'see API.md')}</div>
<div class="meaning"><h4>What it is for</h4><p>${esc(a.meaning)}</p></div></div>
<div class="mini">${map(a.key)}<div class="here">● you are here</div></div></div>
<h4>The trees</h4>
<div class="trees"><div class="tc"><div class="cap">${a.reqCap || 'request'}</div>${treeSvg(a.req, col)}</div>
<div class="arrow">→</div>
<div class="tc"><div class="cap">${a.repCap || 'reply'}</div>${treeSvg(a.rep, '#56627a')}</div></div>
<h4>Semtrex pattern</h4><pre>${esc(sec.code)}</pre>
<div class="example"><h4>Example</h4><p>${esc(a.example)}</p></div>
</section>`;
}
html += '</body></html>';
fs.writeFileSync(new URL('./api.html', import.meta.url), html);
