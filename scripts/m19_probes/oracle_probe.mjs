import { readFileSync } from 'node:fs';
const pcm = readFileSync('D:/physx-web/tests/gpu/reference/m19_capsule_box_pcm_oracle.js', 'utf8');
const red = readFileSync('D:/physx-web/tests/gpu/reference/m19_capsule_box_reduction_oracle.js', 'utf8');

// Extract top-level { ... } blocks of the exported array.
function entries(src) {
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}') { depth--; if (depth === 0) out.push(src.slice(start, i + 1)); }
  }
  return out;
}

// Count elements at the top level of the array literal named by `key`.
function arrItems(block, key) {
  const m = block.match(new RegExp('"' + key + '"\\s*:\\s*\\['));
  if (!m) return 0;
  const open = m.index + m[0].length - 1;
  let depth = 0, inStr = false, esc = false, n = 0, seenTop = false;
  for (let i = open; i < block.length; i++) {
    const ch = block[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '[') { depth++; if (depth === 1) { seenTop = true; continue; } }
    else if (ch === ']') { depth--; if (depth === 0) break; }
    if (depth === 1 && ch === '{') n++;
  }
  return seenTop ? n : 0;
}
const num = (b, k) => { const m = b.match(new RegExp('"' + k + '"\\s*:\\s*(-?[\\d.eE+]+)')); return m ? Number(m[1]) : null; };
const faceOf = (b) => { const m = b.match(/"face"\s*:\s*(null|\d+)/); return m ? (m[1] === 'null' ? null : Number(m[1])) : null; };
const strOf = (b, k) => { const m = b.match(new RegExp('"' + k + '"\\s*:\\s*"([^"]*)"')); return m ? m[1] : null; };

const P = entries(pcm), R = entries(red);
let vf = 0, ee = 0;
for (const b of P) { vf += arrItems(b, 'vf'); ee += arrItems(b, 'ee'); }
let ri = 0, rr = 0, rf = 0;
for (const b of R) { ri += num(b, 'reducerInputCount') || 0; rr += arrItems(b, 'retained'); rf += arrItems(b, 'final'); }
console.log('entries pcm/red =', P.length, R.length);
console.log('expectedFeatureRows =', P.filter((b) => faceOf(b) !== null).length * 2);
console.log('expectedVfCandidates =', vf * 2);
console.log('expectedEeCandidates =', ee * 2);
console.log('expectedReducerInput =', ri * 2);
console.log('expectedRetained =', rr * 2);
console.log('expectedFinal =', rf * 2);
console.log('');
console.log('idx name                                          face  status             vf ee  in  ret fin');
for (const b of P) {
  const r = R.find((x) => strOf(x, 'fixture') === strOf(b, 'fixture'));
  console.log(String(num(b, 'index')).padStart(3), strOf(b, 'fixture').padEnd(46),
    String(faceOf(b)).padEnd(6), (strOf(b, 'status') || '').padEnd(18),
    String(arrItems(b, 'vf')).padEnd(3), String(arrItems(b, 'ee')).padEnd(3),
    String(r ? num(r, 'reducerInputCount') : '?').padEnd(4),
    String(r ? arrItems(r, 'retained') : '?').padEnd(4),
    r ? arrItems(r, 'final') : '?');
}
