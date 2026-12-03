import FormTemplate from '../../models/FormTemplate.js';

const same = (v, fp) => v.fingerprint && (v.fingerprint.sha256 === fp.sha256 || (fp.text_hash
  && v.fingerprint.text_hash === fp.text_hash && v.fingerprint.page_sizes === fp.page_sizes
  && (v.fingerprint.field_names || null) === (fp.field_names || null)));

const worthReusing = (v) => v.fields?.length && (v.corrected_at || v.read_by?.how === 'ai'
  || ['ai', 'ocr'].includes(v.fields[0]?.found_by));

export async function savedReadFor(fp, dealerId) {
  if (!fp?.sha256) return null;
  const or = [{ 'versions.fingerprint.sha256': fp.sha256 }];
  if (fp.text_hash) or.push({ 'versions.fingerprint.text_hash': fp.text_hash });
  const found = await FormTemplate.find({ $or: or, deleted_at: null }).select('dealer_id versions').lean();
  const own = (h) => String(h.t.dealer_id) === String(dealerId);
  const hits = found.flatMap((t) => (t.versions || []).filter((v) => same(v, fp) && worthReusing(v)).map((v) => ({ t, v })))
    .filter((h) => own(h) || !h.v.corrected_at);
  if (!hits.length) return null;
  hits.sort((a, b) => own(b) - own(a) || Boolean(b.v.corrected_at) - Boolean(a.v.corrected_at)
    || new Date(b.v.corrected_at || b.v.created_at || 0) - new Date(a.v.corrected_at || a.v.created_at || 0));
  const { t, v } = hits[0];
  return { fields: v.fields, tables: v.tables || [], title: v.ai_title || null, form_kind: v.form_kind || 'customer', read_by: v.read_by || null,
    reused_from: { template_id: t._id, version: v.version, dealer_id: String(t.dealer_id) } };
}

export const reuseFor = (dealerId) => (fp) => savedReadFor(fp, dealerId);
