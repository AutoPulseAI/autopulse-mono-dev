import { PDFDocument } from 'pdf-lib';
import { MAX_BYTES, describe, detectFields, fail, readPages } from './detect.js';
import { scanRead } from './scanRead.js';
import { aiAvailable, aiRead } from './aiRead.js';
import { clearFillable } from './clean.js';
import { findPrefilled, removeText } from './strip.js';

const isJpg = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

export async function asPdf(buffer, filename = '') {
  if (!buffer?.length) throw fail('The file is empty', 400);
  if (buffer.length > MAX_BYTES) throw fail('The file is larger than 15 MB', 400);
  if (buffer.subarray(0, 1024).indexOf('%PDF-') >= 0) return { buffer, filename, converted: false };
  if (isJpg(buffer) || isPng(buffer)) {
    const doc = await PDFDocument.create();
    let img;
    try { img = isJpg(buffer) ? await doc.embedJpg(buffer) : await doc.embedPng(buffer); } catch {
      throw fail('The picture could not be read. Upload it as a PDF, JPG or PNG.', 400);
    }
    const width = 612; const height = (img.height / img.width) * width;
    doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
    return { buffer: Buffer.from(await doc.save()), filename: `${String(filename).replace(/\.[a-z0-9]+$/i, '') || 'form'}.pdf`, converted: true };
  }
  throw fail('Upload the form as a PDF (or a JPG / PNG picture of it). A Word file: save it as PDF first.', 400);
}

export async function cleanCopy(buffer, found, keep = []) {
  if (found.fillable) return clearFillable(buffer);
  if (found.scan) return { buffer, cleared: [] };
  const targets = findPrefilled(await readPages(buffer))
    .filter((t) => !keep.some((k) => k.page === t.page && Math.abs(k.ux - t.ux) < 1 && Math.abs(k.uy - t.uy) < 1));
  if (!targets.length) return { buffer, cleared: [] };
  const out = await removeText(buffer, targets);
  const cleared = [...out.removed, ...out.boxed].map((t) => ({ page: t.page, kind: t.kind, label: t.label || null, value: t.str,
    ux: t.ux, uy: t.uy, w: t.w, size: t.size, boxed: out.boxed.includes(t) }));
  return { buffer: out.buffer, cleared };
}

export async function localRead(buffer, found) {
  if (found.fields.length) return { fields: found.fields, by: null };
  if (!found.scan) return { fields: [], by: null };
  let local = null;
  try { local = await scanRead(buffer); } catch (e) { console.error('[forms] scan read failed:', e?.message); }
  return { fields: local?.fields || [], by: local?.fields?.length ? 'ocr' : null, labelled: Boolean(local?.labelled) };
}

export async function understand(buffer, found, { filename, retry = false } = {}) {
  const local = await localRead(buffer, found);
  if (aiAvailable()) {
    try {
      const ai = await aiRead(buffer, local.fields, { filename, retry });
      const fields = ai.fields.map((f) => ({ ...f, ...describe(f) }));
      if (fields.length || ai.tables.length) {
        return { fields, tables: ai.tables, title: ai.title, form_kind: ai.form_kind, found_by_ai: true, found_by: 'ai',
          read_by: { how: 'ai', model: ai.model, at: new Date(), retry, usage: ai.usage } };
      }
    } catch (e) {
      if (!local.fields.length) throw fail(e.message, e.status || 422);
      return { fields: local.fields, tables: [], found_by_ai: false, found_by: local.by, read_by: { how: 'local', at: new Date(), ai_error: e.message } };
    }
  }
  if (local.fields.length) return { fields: local.fields, tables: [], found_by_ai: false, found_by: local.by, read_by: { how: 'local', at: new Date() } };
  if (!found.scan) throw fail('No blanks to fill were found on this form.', 422);
  throw fail('This form is a scan (a picture of the page) and no blanks could be read from it. Upload the digital '
    + 'version of the form (from Word, Acrobat or your DMS), or a clearer scan.', 422);
}

export async function readForm(rawBuffer, rawFilename, { reuse } = {}) {
  const pdf = await asPdf(rawBuffer, rawFilename);
  const { filename } = pdf;
  const original = await detectFields(pdf.buffer);
  const { buffer, cleared } = await cleanCopy(pdf.buffer, original);
  const found = cleared.length ? { ...(await detectFields(buffer)), fingerprint: original.fingerprint, cleared } : { ...original, cleared };
  const base = { buffer, original: cleared.length ? pdf.buffer : null, filename, ...found };
  const before = reuse ? await reuse(found.fingerprint) : null;
  if (before) {
    return { ...base, fields: before.fields, tables: before.tables || [], title: before.title || null, form_kind: before.form_kind || 'customer',
      found_by_ai: false, found_by: 'reused', reused_from: before.reused_from, read_by: before.read_by || null };
  }
  return { ...base, ...(await understand(buffer, found, { filename })) };
}
