import { execFile } from 'node:child_process';
import { mkdtemp, readFile as readDisk, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import mongoose from 'mongoose';
import { PDFDocument } from 'pdf-lib';
import dbConnect from '@lib/mongodb';
import FormTemplate from '@models/FormTemplate';
import { fail, formsAccess, json } from '@lib/forms/access';
import { readFile } from '@lib/forms/storage';
import { fillForm } from '@lib/forms/fill';
import { sampleValues } from '@lib/forms/sources';
import { getDealerTimezone } from '@lib/reporting/time';

export const runtime = 'nodejs';

const run = promisify(execFile);
const cache = new Map();
const remember = (key, value) => {
  cache.set(key, value);
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
};

async function render(pdf, page, width) {
  const dir = await mkdtemp(path.join(tmpdir(), 'formpage-'));
  try {
    await writeFile(path.join(dir, 'f.pdf'), pdf);
    await run('pdftoppm', ['-f', String(page), '-l', String(page), '-scale-to-x', String(width), '-scale-to-y', '-1',
      '-png', '-singlefile', path.join(dir, 'f.pdf'), path.join(dir, 'p')], { timeout: 30000 });
    return await readDisk(path.join(dir, 'p.png'));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function GET(req, { params }) {
  await dbConnect();
  const q = new URL(req.url).searchParams;
  const access = await formsAccess(req, q.get('dealer_id'));
  if (access.response) return access.response;
  const { id } = await params;
  const t = mongoose.isValidObjectId(id) ? await FormTemplate.findOne({ _id: id, dealer_id: access.dealerId, deleted_at: null }).lean() : null;
  const v = t?.versions.find((x) => x.version === Number(q.get('version') || t.current_version));
  if (!v?.source_file_id) return fail('No uploaded PDF for this form', 404);
  const sample = q.get('sample') === '1';
  const key = sample ? `${v.source_file_id}:sample:${new Date(t.updatedAt || 0).getTime()}` : `${v.source_file_id}`;
  const samplePdf = async () => cache.get(`${key}:pdf`) || remember(`${key}:pdf`,
    await fillForm(await readFile(v.source_file_id), v.fields || [], sampleValues(await getDealerTimezone(access.dealerId))));
  if (sample && q.get('meta') === '1') {
    const { notes, empty } = await samplePdf();
    return json({ notes, empty: [...new Set(empty)] });
  }
  if (q.get('meta') === '1') {
    const sizes = cache.get(`${key}:meta`) || remember(`${key}:meta`, await (async () => {
      const doc = await PDFDocument.load(await readFile(v.source_file_id), { updateMetadata: false });
      return doc.getPages().map((p) => { const b = p.getMediaBox(); return { x: b.x, y: b.y, w: b.width, h: b.height, rot: p.getRotation().angle }; });
    })());
    return json({ pages: sizes });
  }
  const page = Math.max(1, Number(q.get('n')) || 1);
  const width = Math.min(1600, Math.max(120, Number(q.get('w')) || 400));
  const imgKey = `${key}:${page}:${width}`;
  let png = cache.get(imgKey);
  if (!png) {
    try { png = remember(imgKey, await render(sample ? (await samplePdf()).pdf : await readFile(v.source_file_id), page, width)); } catch (e) {
      return fail('The page picture could not be made', 500);
    }
  }
  return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' } });
}
