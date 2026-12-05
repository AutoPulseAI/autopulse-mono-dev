import FormTemplate from '../../models/FormTemplate.js';
import FormCorrection from '../../models/FormCorrection.js';
import { detectFields } from './detect.js';
import { understand } from './read.js';
import { aiAvailable } from './aiRead.js';
import { readFile } from './storage.js';
import { queueProof } from './proofCheck.js';

const overlaps = (a, b) => {
  if (a.page !== b.page) return false;
  if (a.pdf_field && b.pdf_field) return a.pdf_field === b.pdf_field && (a.pdf_option || null) === (b.pdf_option || null);
  const w = Math.min(a.x + (a.w || 0), b.x + (b.w || 0)) - Math.max(a.x, b.x);
  return w > 0.5 * Math.min(a.w || 1, b.w || 1) && Math.abs(a.y - b.y) < 8;
};

export async function readAgain(t, dealerId, actor, { retry = true, auto = false } = {}) {
  const v = t.versions.find((x) => x.version === t.current_version);
  if (!v?.source_file_id) return { error: 'This form needs to be uploaded again' };
  const buffer = await readFile(v.source_file_id);
  const found = await detectFields(buffer);
  let res;
  try { res = await understand(buffer, found, { filename: v.source_filename, retry }); } catch (e) { return { error: e.message, status: e.status || 422 }; }
  if (res.read_by?.how !== 'ai') return { error: res.read_by?.ai_error || 'The AI that reads forms is not set up on this server.', status: 502 };
  const old = (v.fields || []).map((f) => (f?.toObject ? f.toObject() : { ...f }));
  const kept = old.filter((f) => f.corrected);
  const removed = (await FormCorrection.find({ template_id: t._id, version: v.version, action: 'deleted' }).select('before').lean()).map((c) => c.before).filter(Boolean);
  const fields = [...res.fields.filter((f) => !kept.some((k) => overlaps(k, f)) && !removed.some((r) => overlaps(r, f))), ...kept];
  const version = Math.max(0, ...t.versions.map((x) => x.version)) + 1;
  t.versions.push({ version, source_file_id: v.source_file_id, source_filename: v.source_filename, fillable: v.fillable, pages: v.pages,
    fields, tables: res.tables, form_kind: res.form_kind, ai_title: res.title, read_by: res.read_by, fingerprint: v.fingerprint,
    original_file_id: v.original_file_id || null, cleared: v.cleared || [], corrected_at: kept.length ? new Date() : null,
    created_by: actor.by, created_by_name: actor.by_name });
  t.current_version = version;
  t.markModified('versions');
  t.history.push({ ...actor, action: 'read again', detail: `v${version}: ${auto ? 'read by the new form reader' : 'read again more carefully'}, ${fields.length} blanks`
    + `${kept.length ? `, ${kept.length} of your corrections kept` : ''}` });
  return { ok: true };
}


const running = new Set();
const needsRead = (t) => {
  const v = (t.versions || []).find((x) => x.version === t.current_version);
  return v?.source_file_id && v.read_by?.how !== 'ai' && !t.ai_reread_at;
};

export function rereadOldForms(dealerId, templates) {
  const key = String(dealerId);
  if (running.has(key) || !aiAvailable()) return;
  const todo = templates.filter(needsRead).map((t) => t._id);
  if (!todo.length) return;
  running.add(key);
  (async () => {
    for (const id of todo) {
      const t = await FormTemplate.findOne({ _id: id, deleted_at: null });
      if (!t || !needsRead(t)) continue;
      t.ai_reread_at = new Date();
      try {
        const r = await readAgain(t, key, { by: null, by_name: 'AutoPulse form reader' }, { retry: false, auto: true });
        if (r.error) t.ai_reread_error = String(r.error).slice(0, 300);
      } catch (e) { t.ai_reread_error = String(e?.message || e).slice(0, 300); }
      await t.save();
      if (!t.ai_reread_error) queueProof(t._id);
    }
  })().catch((e) => console.error('[forms] re-read of old forms', e?.message)).finally(() => running.delete(key));
}
