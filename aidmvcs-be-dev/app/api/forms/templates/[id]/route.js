import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import FormTemplate from '@models/FormTemplate';
import { actorOf, canManageForms, fail, formsAccess, json, templateSummary } from '@lib/forms/access';
import { readForm } from '@lib/forms/read';
import { readAgain } from '@lib/forms/reread';
import { queueProof } from '@lib/forms/proofCheck';
import FormCorrection from '@models/FormCorrection';
import { reuseFor } from '@lib/forms/reuse';
import { CHECKABLE, SOURCES, isSource, sourceLabel } from '@lib/forms/sources';
import { saveFile } from '@lib/forms/storage';
import { uniqueName } from '@lib/forms/naming';

export const runtime = 'nodejs';

async function load(req, params, dealerId) {
  const access = await formsAccess(req, dealerId);
  if (access.response) return access;
  const { id } = await params;
  const t = mongoose.isValidObjectId(id) ? await FormTemplate.findOne({ _id: id, dealer_id: access.dealerId, deleted_at: null }) : null;
  if (!t) return { response: fail('Form not found', 404) };
  return { ...access, t };
}

const CONTEXTS = ['buyer', 'co_buyer', 'dealer', 'trade_in', 'vehicle_being_bought'];
const KIND_NAME = { pdf_field: 'Fillable field', blank: 'Blank line', checkbox: 'Checkbox' };
const detail = (t) => {
  const v = t.versions.find((x) => x.version === t.current_version) || {};
  return { template: templateSummary(t.toObject()),
    fields: (v.fields || []).map((f, i) => ({ n: i + 1, id: f.id, label: f.label, page: f.page,
      x: f.x, y: f.y, w: f.w, h: f.h, source: f.source || null,
      fills_with: f.source && f.fill_policy !== 'person' ? sourceLabel(f.source) : f.field_type === 'replace' && f.text ? `"${f.text}"` : null,
      text: f.text || null, bold: Boolean(f.bold), font_size: f.font_size || null,
      field_type: f.field_type || 'text', context: f.context || 'buyer', fill_policy: f.fill_policy || (f.source ? 'automatic' : 'person'),
      confidence: f.confidence ?? null, corrected: Boolean(f.corrected), kind: KIND_NAME[f.kind] || 'Blank line',
      option: f.option || null, group: f.group || null, section: f.section || null,
      proof_issue: f.proof_issue || null, proof_fixed: Boolean(f.proof_fixed) })),
    proof: v.proof ? { status: v.proof.status, at: v.proof.at || null, fixed: (v.proof.fixed || []).length, left: (v.proof.left || []).length, error: v.proof.error || null } : null,
    tables: v.tables || [], form_kind: v.form_kind || 'customer', read_by: v.read_by ? { how: v.read_by.how, model: v.read_by.model || null, at: v.read_by.at || null, retry: Boolean(v.read_by.retry), ai_error: v.read_by.ai_error || null } : null,
    reread: { at: t.ai_reread_at || null, error: t.ai_reread_error || null },
    sources: SOURCES.map((x) => ({ key: x.key, label: `${x.group}: ${x.label}`, sensitive: x.sensitive })),
    contexts: CONTEXTS, reused_from: v.reused_from || null, history: t.history.slice(-20).reverse() };
};

const DRAWN_TYPES = ['text', 'checkbox', 'signature', 'initials', 'replace'];

function newField(fields, c) {
  const [page, x, y, w, h] = ['page', 'x', 'y', 'w', 'h'].map((k) => Number(c[k]));
  if (![page, x, y, w, h].every(Number.isFinite) || page < 1 || page > 500 || x < 0 || y < 0 || x > 5000 || y > 5000
    || w < 4 || h < 4 || w > 5000 || h > 2000) return { error: 'The new blank is not on the page' };
  let n = fields.length + 1;
  while (fields.some((f) => f.id === `m${n}`)) n += 1;
  const f = { id: `m${n}`, kind: 'blank', label: 'New blank', page, x, y, w, h, size: 10,
    field_type: DRAWN_TYPES.includes(c.field_type) ? c.field_type : 'text', context: 'buyer', source: null, fill_policy: 'person', found_by: 'person', rot: 0 };
  fields.push(f);
  return { i: fields.length - 1 };
}

function correctFields(v, list) {
  if (!Array.isArray(list)) return { error: 'fields must be a list' };
  const plain = (f) => (f?.toObject ? f.toObject() : { ...f });
  const fields = (v.fields || []).map(plain);
  const changes = [];
  for (const c of list) {
    let i;
    if (c?.add) {
      const made = newField(fields, c);
      if (made.error) return made;
      i = made.i;
    } else i = fields.findIndex((f) => f.id === c?.id);
    if (i < 0) return { error: `Blank ${c?.id} is not on this form` };
    const before = c.add ? null : { ...fields[i] };
    const id = fields[i].id;
    if (c.delete) { fields.splice(i, 1); changes.push({ id, action: 'deleted', before, after: null }); continue; }
    const f = fields[i];
    if (c.label !== undefined) f.label = String(c.label || '').trim().slice(0, 80) || f.label;
    if (c.context !== undefined) { if (!CONTEXTS.includes(c.context)) return { error: `Unknown part of the form: ${c.context}` }; f.context = c.context; }
    if (c.field_type !== undefined && f.kind !== 'pdf_field' && f.field_type !== 'radio') {
      if (!DRAWN_TYPES.includes(c.field_type)) return { error: `Unknown kind of blank: ${c.field_type}` };
      f.field_type = c.field_type;
      if (f.field_type !== 'replace') f.text = undefined;
    }
    if (c.text !== undefined && f.field_type === 'replace') f.text = String(c.text || '').replace(/\s+/g, ' ').trim().slice(0, 200) || undefined;
    if (c.bold !== undefined && f.field_type === 'replace') f.bold = Boolean(c.bold) || undefined;
    if (c.font_size !== undefined && f.field_type === 'replace') {
      const n = Number(c.font_size);
      if (c.font_size !== null && (!Number.isFinite(n) || n < 6 || n > 72)) return { error: 'Text size must be between 6 and 72' };
      f.font_size = c.font_size === null ? undefined : n;
    }
    if (c.source !== undefined) { if (c.source && !isSource(c.source)) return { error: `Unknown data: ${c.source}` }; f.source = c.source || null; }
    if (c.fill_policy !== undefined) f.fill_policy = c.fill_policy === 'person' ? 'person' : 'automatic';
    for (const k of ['x', 'y', 'w', 'h']) {
      if (c[k] === undefined || c.add) continue;
      if (f.kind === 'pdf_field') return { error: `Blank "${f.label}" is part of the PDF and can't be moved` };
      const n = Number(c[k]);
      if (!Number.isFinite(n) || n < 0 || n > 5000 || (['w', 'h'].includes(k) && n < 4)) return { error: `Bad ${k} for blank ${id}` };
      f[k] = Math.round(n * 10) / 10;
      f.cells = undefined;
    }
    if (f.kind !== 'pdf_field' && (c.h !== undefined || c.add)) f.size = Math.round(Math.max(6, Math.min(12, (f.h || 10) - 2)) * 10) / 10;
    for (const k of ['x', 'y', 'w', 'h']) if (Number.isFinite(f[k])) f[k] = Math.round(f[k] * 10) / 10;
    if (c.option !== undefined && ['checkbox', 'radio'].includes(f.field_type)) f.option = String(c.option || '').trim().slice(0, 40) || null;
    if (['signature', 'initials'].includes(f.field_type) || (['checkbox', 'radio'].includes(f.field_type) && !(CHECKABLE[f.source] && f.option))
      || (f.context === 'co_buyer' && !f.source?.startsWith('co_buyer.'))) f.source = null;
    if (!f.source) f.fill_policy = 'person';
    f.bbox = [f.x, f.y, f.x + (f.w || 0), f.y + (f.h || f.size || 0)].map((n) => Math.round(n * 10) / 10);
    f.corrected = true; f.confidence = 1; f.proof_issue = undefined;
    changes.push({ id, action: c.add ? 'added' : 'changed', before, after: { ...f } });
  }
  v.fields = fields;
  return { changes };
}

export async function GET(req, { params }) {
  await dbConnect();
  const found = await load(req, params, new URL(req.url).searchParams.get('dealer_id'));
  if (found.response) return found.response;
  return json(detail(found.t));
}

export async function PATCH(req, { params }) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const found = await load(req, params, body?.dealer_id);
  if (found.response) return found.response;
  if (!(await canManageForms(found.user))) return fail('You do not have permission to manage forms', 403);
  const { t } = found;
  const actor = actorOf(found.user);
  if (body.reread === true) {
    const done = await readAgain(t, found.dealerId, actor);
    if (done.error) return fail(done.error, done.status || 409);
    await t.save();
    queueProof(t._id);
    return json(detail(t));
  }
  if (body.name !== undefined) {
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) return fail('Give the form a name', 400);
    if (name.toLowerCase() !== t.name.toLowerCase() && (await uniqueName(FormTemplate, found.dealerId, name, t._id)) !== name) {
      return fail(`A form named "${name}" already exists`, 409);
    }
    if (name !== t.name) { t.history.push({ ...actor, action: 'renamed', detail: `"${t.name}" -> "${name}"` }); t.name = name; }
  }
  let recheck = false;
  if (body.fields !== undefined) {
    const v = t.versions.find((x) => x.version === t.current_version);
    if (!v) return fail('This form needs to be uploaded again', 409);
    const done = correctFields(v, body.fields);
    if (done.error) return fail(done.error, 422);
    if (done.changes.length) {
      recheck = true;
      v.corrected_at = new Date();
      t.markModified('versions');
      t.history.push({ ...actor, action: 'blanks corrected', detail: `${done.changes.length} blank(s): `
        + done.changes.map((c) => `${c.action === 'deleted' ? 'removed' : c.action} "${c.before?.label || c.after?.label || c.id}"`).join(', ').slice(0, 300) });
      await FormCorrection.insertMany(done.changes.map((c) => ({ dealer_id: found.dealerId, template_id: t._id,
        version: v.version, field_id: c.id, action: c.action, before: c.before, after: c.after, by: actor.by, by_name: actor.by_name })));
    }
  }
  if (body.category !== undefined) {
    const category = String(body.category || 'Other').trim().slice(0, 40) || 'Other';
    if (category !== t.category) { t.history.push({ ...actor, action: 'category', detail: `${t.category || 'Other'} -> ${category}` }); t.category = category; }
  }
  if (body.active !== undefined && Boolean(body.active) !== (t.active !== false)) {
    t.active = Boolean(body.active);
    t.history.push({ ...actor, action: t.active ? 'switched on' : 'switched off' });
  }
  await t.save();
  if (recheck) queueProof(t._id);
  return json(detail(t));
}

export async function POST(req, { params }) {
  await dbConnect();
  let form;
  try { form = await req.formData(); } catch { return fail('Send the PDF as multipart/form-data', 400); }
  const found = await load(req, params, form.get('dealer_id'));
  if (found.response) return found.response;
  if (!(await canManageForms(found.user))) return fail('You do not have permission to manage forms', 403);
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') return fail('Choose the new PDF', 400);
  let found2;
  try { found2 = await readForm(Buffer.from(await file.arrayBuffer()), file.name, { reuse: reuseFor(found.dealerId) }); } catch (e) { return fail(e.message, e.status || 400); }
  const { t } = found;
  const actor = actorOf(found.user);
  const { fields } = found2;
  const saved = found2.found_by === 'reused' ? { reused_from: found2.reused_from } : null;
  const fileId = await saveFile(found2.buffer, { filename: found2.filename, dealerId: found.dealerId, kind: 'form' });
  const originalId = found2.original ? await saveFile(found2.original, { filename: found2.filename, dealerId: found.dealerId, kind: 'form-original' }) : null;
  const cleanedNote = { original_file_id: originalId, cleared: found2.cleared || [], review: 'needs_review' };
  const version = Math.max(0, ...t.versions.map((x) => x.version)) + 1;
  t.versions.push({ version, source_file_id: fileId, source_filename: found2.filename || null, fillable: found2.fillable,
    pages: found2.pages, fields, tables: found2.tables || [], form_kind: found2.form_kind || 'customer', ai_title: found2.title || null,
    read_by: found2.read_by || null, fingerprint: found2.fingerprint, ...(saved ? { reused_from: saved.reused_from } : {}), ...cleanedNote,
    created_by: actor.by, created_by_name: actor.by_name });
  t.current_version = version;
  t.history.push({ ...actor, action: 'new version', detail: `v${version}: ${found2.filename || 'PDF'}, ${fields.length} blanks`
    + `${saved ? ' (same form as before: saved blanks reused)' : ''}` });
  await t.save();
  queueProof(t._id);
  return json(detail(t));
}

export async function DELETE(req, { params }) {
  await dbConnect();
  const found = await load(req, params, new URL(req.url).searchParams.get('dealer_id'));
  if (found.response) return found.response;
  if (!(await canManageForms(found.user))) return fail('You do not have permission to manage forms', 403);
  const { t } = found;
  const actor = actorOf(found.user);
  t.deleted_at = new Date(); t.deleted_by_name = actor.by_name; t.active = false;
  t.history.push({ ...actor, action: 'deleted' });
  await t.save();
  return json({ deleted: true });
}
