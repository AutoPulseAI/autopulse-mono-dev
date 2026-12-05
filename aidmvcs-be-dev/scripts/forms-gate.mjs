import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fillForm } from '../app/lib/forms/fill.js';
import { sampleSets } from '../app/lib/forms/sources.js';
import { readPagesWithScans } from '../app/lib/forms/scanGeometry.js';
import { cellsFor } from '../app/lib/forms/proofCheck.js';

const dir = process.argv[2];
const approve = process.argv.includes('--approve');
if (!dir || !existsSync(dir)) { console.error('Usage: node scripts/forms-gate.mjs <folder> [--approve]'); process.exit(2); }

const r1 = (n) => Math.round(n * 10) / 10;
const overlap = (a, b) => {
  if (a.page !== b.page) return 0;
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0); const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h; const area = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);
  return inter / (area(a) + area(b) - inter);
};

async function signature(buffer, fields) {
  const pages = await readPagesWithScans(buffer, { words: false });
  const cells = await cellsFor(buffer, fields.filter((f) => !f.cells), pages);
  const list = fields.map((f) => (cells.has(f.id) ? { ...f, cells: cells.get(f.id).map((c) => [r1(c.x0), r1(c.x1)]) } : f));
  const sets = {};
  for (const set of sampleSets('America/New_York')) {
    const { notes, filled } = await fillForm(buffer, list, set.values, { pages });
    sets[set.name] = { filled, notes: notes.map((n) => `${n.id}: ${n.issue}`).sort() };
  }
  return { blanks: list.map((f) => [f.id, f.page, r1(f.x), r1(f.y), r1(f.w || 0), f.source || null, f.cells?.length || 0]), sets };
}

function accuracy(fields, truth) {
  const boxes = fields.map((f) => ({ f, page: f.page, x0: f.x, y0: f.y - 2, x1: f.x + (f.w || 0), y1: f.y + (f.h || f.size || 10) }));
  let found = 0; let right = 0;
  for (const t of truth) {
    const best = boxes.map((b) => ({ b, o: overlap(b, t) })).sort((a, z) => z.o - a.o)[0];
    if (!best || best.o < 0.3) continue;
    found += 1;
    if ((best.b.f.source || null) === (t.source || null)) right += 1;
  }
  return { truth: truth.length, found, right, score: truth.length ? Math.round((right / truth.length) * 1000) / 10 : null };
}

let failed = 0; const scores = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort()) {
  const base = path.join(dir, file.replace(/\.pdf$/, ''));
  if (!existsSync(`${base}.fields.json`)) { console.log(`SKIP ${file}: no .fields.json`); continue; }
  const buffer = readFileSync(path.join(dir, file));
  const fields = JSON.parse(readFileSync(`${base}.fields.json`, 'utf8'));
  const sig = await signature(buffer, fields);
  const truthFile = `${base}.truth.json`;
  const acc = existsSync(truthFile) ? accuracy(fields, JSON.parse(readFileSync(truthFile, 'utf8'))) : null;
  if (acc) scores.push(acc);
  const approvedFile = `${base}.approved.json`;
  if (approve || !existsSync(approvedFile)) {
    writeFileSync(approvedFile, `${JSON.stringify(sig, null, 1)}\n`);
    console.log(`APPROVED ${file}${acc ? ` · ${acc.score}% right (${acc.right}/${acc.truth})` : ''}`);
    continue;
  }
  const old = JSON.parse(readFileSync(approvedFile, 'utf8'));
  const same = JSON.stringify(old) === JSON.stringify(sig);
  if (!same) failed += 1;
  console.log(`${same ? 'SAME' : 'CHANGED'} ${file}${acc ? ` · ${acc.score}% right (${acc.right}/${acc.truth})` : ''}`);
  if (!same) {
    for (const k of Object.keys(sig.sets)) {
      const was = new Set(old.sets?.[k]?.notes || []); const now = new Set(sig.sets[k].notes);
      for (const n of now) if (!was.has(n)) console.log(`   + ${k}: ${n}`);
      for (const n of was) if (!now.has(n)) console.log(`   - ${k}: ${n}`);
    }
    if (JSON.stringify(old.blanks) !== JSON.stringify(sig.blanks)) console.log('   blanks moved, added or remapped');
  }
}
if (scores.length) {
  const t = scores.reduce((s, a) => ({ truth: s.truth + a.truth, right: s.right + a.right }), { truth: 0, right: 0 });
  console.log(`ACCURACY ${Math.round((t.right / t.truth) * 1000) / 10}% of ${t.truth} labelled blanks land with the right data`);
}
process.exit(failed ? 1 : 0);
