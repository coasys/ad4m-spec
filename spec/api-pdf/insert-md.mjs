// Puts each API's explanation into spec/API.md, right after its status line.
// Idempotent: an existing explanation paragraph (starts with "**Use:**") is replaced.
import fs from 'node:fs';
import { APIS } from './apis.mjs';
const file = new URL('../API.md', import.meta.url);
const lines = fs.readFileSync(file, 'utf8').split('\n');
const out = [];
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (l.startsWith('**Use:**')) { if (lines[i + 1] === '') i++; continue; }
  out.push(l);
  const m = l.match(/^### (\d+\.\d+) /);
  if (!m) continue;
  const a = APIS.find((x) => x.id === m[1]);
  if (!a) throw new Error('no entry for ' + m[1]);
  if (lines[i + 1] && /^[[(]/.test(lines[i + 1])) out.push(lines[++i]);
  out.push('', `**Use:** ${a.meaning} *Example:* ${a.example}`);
  if (lines[i + 1] !== '') out.push('');
}
fs.writeFileSync(file, out.join('\n'));
