import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { readPages } from './detect.js';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const DPI = 150;
let cvReady = null;

async function opencv() {
  if (!cvReady) {
    cvReady = within((async () => {
      const mod = require('@techstark/opencv-js');
      const cv = typeof mod.then === 'function' ? await mod : mod;
      if (!cv.Mat) await new Promise((resolve) => { cv.onRuntimeInitialized = resolve; });
      return cv;
    })(), 60000, 'OpenCV start').catch((e) => { cvReady = null; throw e; });
  }
  return cvReady;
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

function boxesOf(cv, mask) {
  const contours = new cv.MatVector(); const hier = new cv.Mat();
  cv.findContours(mask, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  const out = [];
  for (let i = 0; i < contours.size(); i += 1) { const c = contours.get(i); out.push(cv.boundingRect(c)); c.delete(); }
  contours.delete(); hier.delete();
  return out;
}

export async function imageGeometry(img) {
  const cv = await opencv();
  const { width, height } = img;
  const src = cv.matFromArray(height, width, cv.CV_8UC1, Array.from(img.data.subarray(0, width * height)));
  const bin = new cv.Mat();
  cv.adaptiveThreshold(src, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 25, 15);
  const hMask = new cv.Mat(); const vMask = new cv.Mat();
  const hKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(Math.max(20, Math.round(width / 45)), 1));
  const vKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(1, Math.max(6, Math.round(DPI / 25))));
  cv.morphologyEx(bin, hMask, cv.MORPH_OPEN, hKernel);
  cv.morphologyEx(bin, vMask, cv.MORPH_OPEN, vKernel);
  const hs = boxesOf(cv, hMask).filter((r) => r.height <= 6 && r.width >= width * 0.03)
    .map((r) => ({ x0: r.x, x1: r.x + r.width, y: r.y + r.height / 2 }));
  const near = (r, y) => hs.some((h) => r.x >= h.x0 - 2 && r.x <= h.x1 + 2 && Math.abs(y - h.y) <= 4);
  const vs = boxesOf(cv, vMask).filter((r) => r.width <= 6 && (r.height >= height * 0.03 || (near(r, r.y) && near(r, r.y + r.height))))
    .map((r) => ({ x: r.x + r.width / 2, y0: r.y, y1: r.y + r.height }));
  [src, bin, hMask, vMask, hKernel, vKernel].forEach((m) => m.delete());
  return { h: hs, v: vs };
}

async function has(cmd) {
  try { await run(cmd, ['--version'], { timeout: 10000 }); return true; } catch (e) { return e?.code !== 'ENOENT'; }
}

async function ocrWords(file) {
  const { stdout } = await run('tesseract', [file, 'stdout', '--psm', '11', 'tsv'], { timeout: 120000, maxBuffer: 32 * 1024 * 1024 });
  const words = [];
  for (const row of stdout.split('\n').slice(1)) {
    const c = row.split('\t');
    if (c.length < 12 || c[0] !== '5') continue;
    const text = c[11].trim(); const conf = Number(c[10]);
    if (!text || conf < 30 || /^[_\-.|]+$/.test(text)) continue;
    const [x, y, w, h] = c.slice(6, 10).map(Number);
    words.push({ text, x, y, w, h });
  }
  return words;
}

const within = (promise, ms, what) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms); })]).finally(() => clearTimeout(timer));
};

async function jsOcrWords(file) {
  const { createWorker } = require('tesseract.js');
  const langPath = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0');
  const worker = await createWorker('eng', 1, { langPath, cacheMethod: 'none', gzip: true });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    const { data } = await worker.recognize(file, {}, { blocks: true });
    return (data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)))
      .map((w) => ({ text: String(w.text || '').trim(), conf: w.confidence, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0 }))
      .filter((w) => w.text && w.conf >= 30 && !/^[_\-.|]+$/.test(w.text));
  } finally { await worker.terminate().catch(() => null); }
}

async function toPng(pgm, dir, page) {
  const out = path.join(dir, `png${page}`);
  await run('pdftoppm', ['-r', String(DPI), '-gray', '-png', '-singlefile', '-f', String(page), '-l', String(page), path.join(dir, 'in.pdf'), out], { timeout: 120000 });
  return `${out}.png`;
}

const isScanPage = (p) => !p.items.length && p.h.length < 3;

export async function readPagesWithScans(buffer, { words = true } = {}) {
  const pages = await readPages(buffer);
  const scans = pages.filter(isScanPage);
  if (!scans.length) return pages;
  const dir = await mkdtemp(path.join(tmpdir(), 'form-geo-'));
  try {
    await writeFile(path.join(dir, 'in.pdf'), buffer);
    const binary = words && await has('tesseract');
    for (const p of scans) {
      await run('pdftoppm', ['-r', String(DPI), '-gray', '-f', String(p.page), '-l', String(p.page), path.join(dir, 'in.pdf'), path.join(dir, `p${p.page}`)], { timeout: 120000 });
      const file = (await readdir(dir)).find((f) => f.startsWith(`p${p.page}-`) || f === `p${p.page}.pgm`);
      if (!file) continue;
      const img = parsePgm(await readFile(path.join(dir, file)));
      const sx = p.width / img.width; const sy = p.height / img.height;
      const geo = await imageGeometry(img).catch((e) => { console.error('[forms] scan lines', e?.message); return null; });
      if (!geo) continue;
      p.h = geo.h.map((s) => ({ x0: s.x0 * sx, x1: s.x1 * sx, y: p.height - s.y * sy }));
      p.v = geo.v.map((s) => ({ x: s.x * sx, y0: p.height - s.y1 * sy, y1: p.height - s.y0 * sy }));
      if (words) {
        const list = binary ? await ocrWords(path.join(dir, file)).catch(() => []) : await within(jsOcrWords(await toPng(path.join(dir, file), dir, p.page)), 180000, 'reading words').catch(() => []);
        p.items = list.map((w) => ({ str: w.text, x: w.x * sx, y: p.height - (w.y + w.h) * sy, w: w.w * sx, size: Math.max(6, w.h * sy * 1.25), ocr: true }));
      }
      p.scan = true;
    }
    return pages;
  } finally { await rm(dir, { recursive: true, force: true }).catch(() => null); }
}
