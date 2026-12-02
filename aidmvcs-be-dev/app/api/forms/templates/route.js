// The dealership's Forms Library (SOW v6 Deliverable K).
//   GET  ?dealer_id[&usable=1]  -> { templates, can_manage }  (usable: switched on and allowed for the caller - the
//                                  list behind the customer profile's "Export to form")
//   POST multipart: dealer_id, name, file (PDF, or a JPG / PNG of the form) -> the form is stored as uploaded and its
//        blanks found and matched to customer data (lib/forms/read.js: from the PDF; a scan by our OCR reader, the AI
//        only once when that finds nothing). The same form uploaded before reuses its
//        saved blanks and corrections (lib/forms/reuse.js). Library managers only ("Manage Account Information" /
//        dealer account). Standard forms: api/forms/templates/standard.
// Errors: 400 not a PDF / picture, locked, damaged · 422 nothing to fill / XFA / a scan · 401 · 403.
import dbConnect from '@lib/mongodb';
import FormTemplate from '@models/FormTemplate';
import { actorOf, canManageForms, canUseTemplate, fail, formsAccess, json, templateSummary } from '@lib/forms/access';
import { redetectEmpty } from '@lib/forms/detect';
import { readForm } from '@lib/forms/read';
import { savedFieldsFor } from '@lib/forms/reuse';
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
  try { found = await readForm(Buffer.from(await file.arrayBuffer()), file.name); } catch (e) { return fail(e.message, e.status || 400); }
  // Parse once per form (the user, 16 Nov 2026): the same form uploaded before takes its saved blanks, corrections
  // included (lib/forms/reuse.js).
  const asked = String(form.get('name') || '').trim();
  const name = await uniqueName(FormTemplate, access.dealerId, asked || found.guess?.name
    || String(file.name || 'Form').replace(/\.(pdf|jpe?g|png)$/i, ''));
  const category = String(form.get('category') || found.guess?.category || 'Other').slice(0, 40);
  const saved = await savedFieldsFor(found.fingerprint, access.dealerId);
  const fields = saved ? saved.fields : found.fields;
  const fileId = await saveFile(found.buffer, { filename: found.filename, dealerId: access.dealerId, kind: 'form' });
  const originalId = found.original ? await saveFile(found.original, { filename: found.filename, dealerId: access.dealerId, kind: 'form-original' }) : null;
  const cleanedNote = { original_file_id: originalId, cleared: found.cleared || [], review: 'needs_review' };
  const actor = actorOf(access.user);
  const t = await FormTemplate.create({ dealer_id: access.dealerId, name, category, active: true, current_version: 1,
    versions: [{ version: 1, source_file_id: fileId, source_filename: found.filename || null, fillable: found.fillable,
      pages: found.pages, fields, fingerprint: found.fingerprint, ...(saved ? { reused_from: saved.reused_from } : {}), ...cleanedNote,
      created_by: actor.by, created_by_name: actor.by_name }],
    history: [{ ...actor, action: 'uploaded', detail: `${found.filename || 'PDF'}: ${fields.length} blanks`
      + `${saved ? ' (the same form was set up before: its blanks and corrections reused)' : ''}`
      + `${!saved && found.found_by ? { ocr: ' (a scan: read on our server)', ai: ' (a scan: read once by the AI)', reused: ' (the same scan was read before: its blanks reused)' }[found.found_by] || '' : ''}, `
      + `${fields.filter((f) => f.source && f.fill_policy !== 'person').length} filled from the customer's data` }] });
  return json({ template: templateSummary(t.toObject()) }, 201);
}
