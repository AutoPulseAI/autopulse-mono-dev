import dbConnect from '@lib/mongodb';
import FormTemplate from '@models/FormTemplate';
import { rereadOldForms } from '@lib/forms/reread';
import { proofOldForms, queueProof } from '@lib/forms/proofCheck';
import { actorOf, canManageForms, canUseTemplate, fail, formsAccess, json, templateSummary } from '@lib/forms/access';
import { redetectEmpty } from '@lib/forms/detect';
import { readForm } from '@lib/forms/read';
import { reuseFor } from '@lib/forms/reuse';
import { readFile, saveFile } from '@lib/forms/storage';
import { uniqueName } from '@lib/forms/naming';

export const runtime = 'nodejs';

export async function GET(req) {
  await dbConnect();
  const params = new URL(req.url).searchParams;
  const access = await formsAccess(req, params.get('dealer_id'));
  if (access.response) return access.response;
  const all = await FormTemplate.find({ dealer_id: access.dealerId, deleted_at: null }).select('-history').sort({ name: 1 }).lean();
  await redetectEmpty(all, { readFile, Model: FormTemplate });
  rereadOldForms(access.dealerId, all);
  proofOldForms(all);
  const list = params.get('usable') === '1'
    ? all.filter((t) => t.active !== false && canUseTemplate(access.user, t)).map(templateSummary).filter((t) => t.ready)
    : all.map(templateSummary);
  return json({ templates: list, can_manage: await canManageForms(access.user) });
}

export async function POST(req) {
  await dbConnect();
  let form;
  try { form = await req.formData(); } catch { return fail('Send the PDF as multipart/form-data', 400); }
  const access = await formsAccess(req, form.get('dealer_id'));
  if (access.response) return access.response;
  if (!(await canManageForms(access.user))) return fail('You do not have permission to manage forms', 403);
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') return fail('Choose the form\'s PDF', 400);
  let found;
  try { found = await readForm(Buffer.from(await file.arrayBuffer()), file.name, { reuse: reuseFor(access.dealerId) }); } catch (e) { return fail(e.message, e.status || 400); }
  const asked = String(form.get('name') || '').trim();
  const name = await uniqueName(FormTemplate, access.dealerId, asked || found.title || found.guess?.name
    || String(file.name || 'Form').replace(/\.(pdf|jpe?g|png)$/i, ''));
  const category = String(form.get('category') || found.guess?.category || 'Other').slice(0, 40);
  const { fields } = found;
  const saved = found.found_by === 'reused' ? { reused_from: found.reused_from } : null;
  const fileId = await saveFile(found.buffer, { filename: found.filename, dealerId: access.dealerId, kind: 'form' });
  const originalId = found.original ? await saveFile(found.original, { filename: found.filename, dealerId: access.dealerId, kind: 'form-original' }) : null;
  const cleanedNote = { original_file_id: originalId, cleared: found.cleared || [], review: 'needs_review' };
  const actor = actorOf(access.user);
  const t = await FormTemplate.create({ dealer_id: access.dealerId, name, category, active: true, current_version: 1,
    versions: [{ version: 1, source_file_id: fileId, source_filename: found.filename || null, fillable: found.fillable,
      pages: found.pages, fields, tables: found.tables || [], form_kind: found.form_kind || 'customer', ai_title: found.title || null,
      read_by: found.read_by || null, fingerprint: found.fingerprint, ...(saved ? { reused_from: saved.reused_from } : {}), ...cleanedNote,
      created_by: actor.by, created_by_name: actor.by_name }],
    history: [{ ...actor, action: 'uploaded', detail: `${found.filename || 'PDF'}: ${fields.length} blanks`
      + `${saved ? ' (the same form was set up before: its blanks and corrections reused)' : ''}`
      + `${!saved && found.found_by ? { ocr: ' (a scan: read on our server)', ai: ' (read once by the AI)' }[found.found_by] || '' : ''}, `
      + `${fields.filter((f) => f.source && f.fill_policy !== 'person').length} filled from the customer's data` }] });
  queueProof(t._id);
  return json({ template: templateSummary(t.toObject()) }, 201);
}
