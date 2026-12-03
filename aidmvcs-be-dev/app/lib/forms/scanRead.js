import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { clean, describe, matchSource, readPages } from './detect.js';

const run = promisify(execFile);
const DPI = 100;
const DARK = 110;
const MIN_RUN = 0.06;
const MAX_RUN = 0.92;
const MAX_THICK = 5;

async function has(cmd) {
  try { await run(cmd, ['--version'], { timeout: 10000 }); return true; } catch (e) { return e?.code !== 'ENOENT' && e?.code !== 127 && !/not found/i.test(e?.message || ''); }
}

function parsePgm(buf) {
  let i = 0; const tok = [];
  while (tok.length < 4) {
    while (/\s/.test(String.fromCharCode(buf[i]))) i += 1;
    if (buf[i] === 0x23) { while (buf[i] !== 0x0a) i += 1; continue; }
    let s = ''; while (!/\s/.test(String.fromCharCode(buf[i]))) { s += String.fromCharCode(buf[i]); i += 1; }
    tok.push(s);
  }
  if (tok[0] !== 'P5') throw new Error('not a PGM');
  return { width: Number(tok[1]), height: Number(tok[2]), data: buf.subarray(i + 1) };
}

export function findLines({ width, height, data }) {
  const raw = [];
  for (let y = 0; y < height; y += 1) {
    let start = -1; let gaps = 0;
    for (let x = 0; x <= width; x += 1) {
      const ink = x < width && data[y * width + x] <= DARK;
      if (ink) { if (start < 0) start = x; gaps = 0; continue; }
      if (start >= 0 && gaps < 2 && x < width) { gaps += 1; continue; }
      if (start >= 0) {
        const len = x - gaps - start;
        if (len >= MIN_RUN * width && len <= MAX_RUN * width) raw.push({ x0: start, x1: x - gaps, y });
        start = -1; gaps = 0;
      }
    }
  }
  const lines = [];
  for (const r of raw) {
    const near = lines.find((l) => r.y - l.yMax <= 1 && Math.min(l.x1, r.x1) - Math.max(l.x0, r.x0) > 0.8 * Math.min(l.x1 - l.x0, r.x1 - r.x0));
    if (near) { near.yMax = r.y; near.x0 = Math.min(near.x0, r.x0); near.x1 = Math.max(near.x1, r.x1); } else lines.push({ ...r, yMin: r.y, yMax: r.y });
  }
  return lines.filter((l) => l.yMax - l.yMin + 1 <= MAX_THICK).map((l) => ({ x0: l.x0, x1: l.x1, y: Math.round((l.yMin + l.yMax) / 2) }));
}

async function ocrWords(file) {
  const { stdout } = await run('tesseract', [file, 'stdout', '--psm', '11', 'tsv'], { timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
  const words = [];
  for (const row of stdout.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const text = c[11].trim(); const conf = Number(c[10]);
    if (!text || conf < 30 || /^[_\-.]+$/.test(text)) continue;
    const [x, y, w, h] = c.slice(6, 10).map(Number);
    words.push({ text, x0: x, y0: y, x1: x + w, y1: y + h, line: `${c[2]}.${c[3]}.${c[4]}` });
  }
  return words;
}

function labelFor(line, words) {
  const rowH = 30;
  const before = words.filter((w) => w.x1 <= line.x0 + 4 && w.x1 >= line.x0 - 0.3 * 1000 && w.y1 <= line.y + 4 && w.y1 >= line.y - rowH)
    .sort((a, b) => a.x0 - b.x0);
  if (before.length) {
    const out = []; for (let i = before.length - 1; i >= 0; i -= 1) {
      if (out.length && out[0].x0 - before[i].x1 > 60) break; out.unshift(before[i]);
    }
    return out.map((w) => w.text).join(' ');
  }
  const above = words.filter((w) => w.y1 <= line.y - 2 && w.y1 >= line.y - 1.6 * rowH && w.x0 >= line.x0 - 10 && w.x0 <= line.x1)
    .sort((a, b) => a.x0 - b.x0);
  return above.map((w) => w.text).join(' ');
}

export async function scanRead(buffer) {
  if (!(await has('pdftoppm'))) return null;
  const ocr = await has('tesseract');
  const dir = await mkdtemp(path.join(tmpdir(), 'form-scan-'));
  try {
    const pdfPath = path.join(dir, 'in.pdf');
    await writeFile(pdfPath, buffer);
    await run('pdftoppm', ['-r', String(DPI), '-gray', pdfPath, path.join(dir, 'p')], { timeout: 120000 });
    const pages = await readPages(buffer);
    const files = (await readdir(dir)).filter((f) => /^p-\d+\.pgm$/.test(f))
      .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
    const fields = []; let n = 0;
    for (let i = 0; i < files.length && i < pages.length; i += 1) {
      const p = pages[i];
      const file = path.join(dir, files[i]);
      const img = parsePgm(await readFile(file));
      const lines = findLines(img);
      if (!lines.length) continue;
      const words = ocr ? await ocrWords(file).catch(() => []) : [];
      const sx = p.width / img.width; const sy = p.height / img.height;
      const tradeDoc = /trade/i.test(words.slice(0, 15).map((w) => w.text).join(' '));
      for (const l of lines) {
        const label = clean(ocr ? labelFor(l, words) : '').split(' ').slice(-6).join(' ');
        if (ocr && !label) continue;
        const x = l.x0 * sx; const w = (l.x1 - l.x0) * sx; const bottom = (img.height - l.y) * sy;
        const size = 9; const [ux, uy] = p.toUser(x + 2, bottom + 2);
        const party = /\b(releasee|seller|dealer|dealership|lessor)\b/i.test(label) ? 'dealer' : 'customer';
        const f = { id: `o${(n += 1)}`, kind: 'blank', found_by: 'ocr', label: label || `Blank ${n}`, page: p.page, x: ux, y: uy,
          w: Math.max(10, w - 4), h: 12, size, rot: p.rotate, source: label ? matchSource(label, { trade: tradeDoc, party }) : null };
        Object.assign(f, describe(f));
        fields.push(f);
      }
    }
    return fields.length ? { fields, labelled: ocr, ocr } : null;
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => null); }
}
