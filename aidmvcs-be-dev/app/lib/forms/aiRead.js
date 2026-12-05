import { clean, readPages } from './detect.js';
import { CHECKABLE, LIST_SOURCES, SOURCES } from './sources.js';

export const API_URL = 'https://api.openai.com/v1/responses';
export const MODELS = { standard: process.env.OPENAI_FORMS_MODEL || 'gpt-6.1-terra', retry: process.env.OPENAI_FORMS_MODEL_RETRY || 'gpt-6.2-sol' };
export const key = () => process.env.OPENAI_API_KEY || process.env.OPENAPI_KEY || '';
export const aiAvailable = () => Boolean(key());

const TYPES = ['text', 'date', 'checkbox', 'radio', 'signature', 'initials'];
const SOURCE_KEYS = SOURCES.map((s) => s.key);
const LIST_KEYS = LIST_SOURCES.map((s) => s.key);
const num = { type: 'number' };
const str = { type: 'string' };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const source = { type: 'string', enum: ['', ...SOURCE_KEYS] };
const type = { type: 'string', enum: TYPES };
const sure = { type: 'string', enum: ['high', 'low'] };

const SCHEMA = obj({
  title: str,
  form_kind: { type: 'string', enum: ['customer', 'list'] },
  fields: { type: 'array', items: obj({ id: str, is_blank: { type: 'boolean' }, label: str, section: str, type, source, option: str, group: str, sure }) },
  missed: { type: 'array', items: obj({ page: { type: 'integer' }, label: str, section: str, type, source, option: str, group: str, sure, x0: num, y0: num, x1: num, y1: num }) },
  tables: { type: 'array', items: obj({ page: { type: 'integer' }, label: str, section: str, rows: { type: 'integer' }, x0: num, y0: num, x1: num, y1: num,
    columns: { type: 'array', items: obj({ label: str, source: { type: 'string', enum: ['', ...LIST_KEYS] }, x0: num, x1: num }) } }) },
});

const keyList = (list) => list.map((s) => `- ${s.key}: ${s.group ? `${s.group}, ` : ''}${s.label}`).join('\n');

const PROMPT = (local) => `This PDF is a car dealership's own paper form. Any customer data that was printed on it has been removed,
so treat every space meant for writing as empty. The dealership prints it from its CRM for one customer, and the CRM writes
its data into the blanks it knows. Read the whole form like a person at the dealership would and describe it.

1. fields: below is every blank our PDF reader found, with its id, page and place (fractions 0 to 1 of the page width and
height, from the top left corner, as the page is seen upright) and the words near it. Return each one, same id:
- is_blank: false only when it is clearly not a space to write in (a decoration line, a heading underline); otherwise true.
- label: what goes in it, in a few words, as a person would name it ("Buyer name", "Trade-in VIN", "Owner signature").
- section: the heading of the part of the form it is in, or "".
- type: text, date, checkbox, radio (one choice of a group where only one may be ticked), signature or initials.
- source: the CRM data that belongs in it, from the list below, or "" when none fits exactly. Mind whose data the blank
  asks for: the buyer, the co-buyer, the vehicle being bought, the trade-in vehicle, the dealership, or a staff member.
  Never give a source to: signatures, initials, prices, fees, taxes, payments, amounts, SSN, date of birth, driver's
  licence, bank, credit, insurance, or anything the customer or staff must decide or write themselves. The trade-in's
  payoff, lienholder, ACV and trade offer are the exception: the CRM holds them, so give those their trade-in source.
  A date blank, including the date beside a signature, gets today's date unless it asks for another date the list
  holds (appointment, visit, lead received) or one the CRM does not hold (birth, delivery, expiry: then "").
  A checkbox or radio gets a source only when the CRM knows the answer for certain: ${Object.entries(CHECKABLE).map(([k, v]) => `${k} (option ${v.join(' / ')})`).join('; ')}.
- option: for a checkbox or radio, the answer ticking it means ("New", "Used", "Yes", "No", "Auto Trans"); else "".
- group: for a checkbox or radio, the question its options answer ("Vehicle is", "Flood vehicle"); else "".
- sure: "low" when you are unsure of the label or source, else "high".

2. missed: every other space meant for writing that the list misses, with its place (x0, y0 top left, x1, y1 bottom
right, fractions of the page, the writing space itself, not its label). Include drawn or printed tick boxes and
Yes / No or New / Used choices to circle or tick: each option is its own checkbox, placed on its box or word. Leave out
the cells of a table you list under tables.

3. tables: grids with repeated rows to fill (a call log's numbered rows, "customer ups", "sold today", a list of trade-ins
or equipment lines). Give the page, the place of the rows (not the header), the number of rows, and each column with its
left and right edge and, when the form lists many customers, the data for that column from the row list below, or "".

form_kind: "list" when the form lists many customers or leads (a daily call log, an ups or sold sheet), else "customer".
title: the form's title as printed (without the dealership's name).

CRM data for one customer:
${keyList(SOURCES)}

CRM data for each row of a list form:
${keyList(LIST_SOURCES)}

Blanks found by our PDF reader:
${local.length ? local.map((f) => `${f.id} | page ${f.page} | ${f.box.map((n) => n.toFixed(3)).join(',')} | ${f.kind}${f.field_type !== 'text' ? ` ${f.field_type}` : ''}${f.option ? ` "${f.option}"` : ''} | ${f.label || ''}`).join('\n') : '(none: the form is a picture, so list every blank under missed)'}`;

async function ask(buffer, filename, model, text) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 300000);
  try {
    const res = await fetch(API_URL, { method: 'POST', signal: ctrl.signal,
      headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, reasoning: { effort: 'medium' },
        text: { format: { type: 'json_schema', name: 'dealer_form', strict: true, schema: SCHEMA } },
        input: [{ role: 'user', content: [
          { type: 'input_file', filename: filename || 'form.pdf', file_data: `data:application/pdf;base64,${buffer.toString('base64')}` },
          { type: 'input_text', text }] }] }) });
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const out = (data.output || []).flatMap((o) => o.content || []).find((c) => c.type === 'output_text')?.text;
    return { answer: JSON.parse(out || '{}'), usage: data.usage || null, model: data.model || model };
  } finally { clearTimeout(timer); }
}

export function viewBoxOf(p, f) {
  const h = f.h || f.size || 10;
  const pts = f.kind === 'pdf_field' || f.field_type === 'checkbox'
    ? [[f.x, f.y], [f.x + f.w, f.y + h]]
    : [[f.x, f.y - 2], [f.x + f.w, f.y + h]];
  const v = pts.map(([x, y]) => p.toView(x, y));
  const xs = v.map((q) => q[0]); const ys = v.map((q) => q[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

export const frac = (p, b) => [b.x0 / p.width, 1 - b.y1 / p.height, b.x1 / p.width, 1 - b.y0 / p.height];
const clamp = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const SURE = { high: 0.9, low: 0.6 };

export function placeText(p, b) {
  const [x0, x1] = [clamp(b.x0), clamp(b.x1)].sort((a, z) => a - z);
  const [y0, y1] = [clamp(b.y0), clamp(b.y1)].sort((a, z) => a - z);
  if (x1 - x0 < 0.01) return null;
  let x = x0 * p.width; let w = (x1 - x0) * p.width; let bottom = (1 - y1) * p.height;
  const height = Math.max(6, (y1 - y0) * p.height);
  const line = p.h.filter((s) => s.x1 - s.x0 < p.width * 0.9 && Math.abs(s.y - bottom) <= 12
    && Math.min(s.x1, x + w) - Math.max(s.x0, x) >= 0.3 * Math.min(w, s.x1 - s.x0))
    .sort((a, z) => Math.abs(a.y - bottom) - Math.abs(z.y - bottom))[0];
  if (line) { bottom = line.y; x = Math.max(x, line.x0); w = Math.min(x + w, line.x1) - x; }
  else {
    const xs = [...p.items.map((it) => it.x), ...p.h.map((s) => s.x0)];
    const xe = [...p.items.map((it) => it.x + it.w), ...p.h.map((s) => s.x1)];
    if (xs.length && (x < Math.min(...xs) - 6 || x + w > Math.max(...xe) + 6)) return null;
  }
  if (w < 8) return null;
  const size = Math.max(6, Math.min(10, height * 0.7));
  const end = x + w;
  for (const it of [...p.items].sort((m, n) => m.x - n.x)) {
    if (!clean(it.str) || it.x + it.w <= x || it.x >= x + (end - x) * 0.5) continue;
    if (Math.min(bottom + size * 1.2, it.y + it.size * 0.7) - Math.max(bottom + 1, it.y) <= Math.min(size, it.size) * 0.3) continue;
    x = it.x + it.w + 3;
  }
  w = end - x;
  if (w < 8) return null;
  const [ux, uy] = p.toUser(x + 2, bottom + 2);
  return { x: ux, y: uy, w: Math.max(10, w - 4), h: height, size };
}

export function placeBox(p, b, used, option) {
  const cx = ((clamp(b.x0) + clamp(b.x1)) / 2) * p.width;
  const cy = (1 - (clamp(b.y0) + clamp(b.y1)) / 2) * p.height;
  const near = (p.sq || []).filter((s) => !used.has(s))
    .map((s) => ({ s, d: Math.hypot(s.x + s.w / 2 - cx, s.y + s.w / 2 - cy) }))
    .filter((o) => o.d <= Math.max(14, o.s.w * 2)).sort((a, z) => a.d - z.d)[0];
  if (near) {
    used.add(near.s);
    const [ux, uy] = p.toUser(near.s.x, near.s.y);
    return { x: ux, y: uy, w: near.s.w, h: near.s.w, size: near.s.w, snapped: true };
  }
  if (!p.items.length) {
    const side = Math.max(7, Math.min(14, (clamp(b.x1) - clamp(b.x0)) * p.width));
    const [ux, uy] = p.toUser(cx - side / 2, cy - side / 2);
    return { x: ux, y: uy, w: side, h: side, size: side, snapped: false };
  }
  const want = clean(option).toLowerCase();
  if (!want) return null;
  const word = p.items.filter((it) => {
    const t = clean(it.str).toLowerCase();
    return t && (t === want || (want.length > 2 && t.startsWith(want)) || (['yes', 'no'].includes(want) && t === want[0]));
  }).map((it) => ({ it, d: Math.hypot(it.x + it.w / 2 - cx, it.y + it.size / 2 - cy) }))
    .filter((o) => o.d <= 90 && !used.has(o.it)).sort((a, z) => a.d - z.d)[0];
  if (!word) return null;
  used.add(word.it);
  const side = Math.max(7, Math.min(14, word.it.size + 2));
  const [ux, uy] = p.toUser(word.it.x + word.it.w / 2 - side / 2, word.it.y - 2);
  return { x: ux, y: uy, w: side, h: side, size: side, snapped: true };
}

function tableOf(p, t) {
  const [x0, x1] = [clamp(t.x0), clamp(t.x1)].sort((a, z) => a - z).map((v) => v * p.width);
  const [top, bottom] = [clamp(t.y0), clamp(t.y1)].sort((a, z) => a - z).map((v) => (1 - v) * p.height);
  const lines = [...new Set(p.h.filter((s) => s.y <= top + 3 && s.y >= bottom - 3 && Math.min(s.x1, x1) - Math.max(s.x0, x0) >= 0.6 * (x1 - x0))
    .map((s) => Math.round(s.y * 2) / 2))].sort((a, z) => z - a);
  const want = Math.max(1, Number(t.rows) || 1);
  let rows;
  if (lines.length >= want + 1) {
    rows = lines.slice(0, want + 1).slice(1).map((y, i) => ({ top: lines[i], bottom: y }));
  } else {
    const step = (top - bottom) / want;
    rows = Array.from({ length: want }, (_, i) => ({ top: top - step * i, bottom: top - step * (i + 1) }));
  }
  const columns = (t.columns || []).map((c) => {
    const [a, z] = [clamp(c.x0), clamp(c.x1)].sort((m, n) => m - n).map((v) => v * p.width);
    const edge = (x) => (p.v || []).filter((s) => s.y0 <= top + 3 && s.y1 >= bottom - 3)
      .map((s) => s.x).sort((m, n) => Math.abs(m - x) - Math.abs(n - x)).find((sx) => Math.abs(sx - x) <= 12);
    return { label: clean(c.label), source: LIST_KEYS.includes(c.source) ? c.source : null, x0: edge(a) ?? a, x1: edge(z) ?? z };
  });
  return { page: p.page, label: clean(t.label), section: clean(t.section), rot: p.rotate,
    rows: rows.map((r) => {
      const [, uy] = p.toUser(0, r.bottom);
      const [, uTop] = p.toUser(0, r.top);
      return { y: Math.round((uy + 2) * 10) / 10, h: Math.round((uTop - uy) * 10) / 10 };
    }),
    columns: columns.map((c) => ({ ...c, x: Math.round((p.toUser(c.x0 + 2, 0)[0]) * 10) / 10, w: Math.round((c.x1 - c.x0 - 4) * 10) / 10 })) };
}

export async function aiRead(buffer, local, { filename, retry = false } = {}) {
  if (!aiAvailable()) throw Object.assign(new Error('The AI that reads forms is not set up on this server.'), { status: 422 });
  const pages = await readPages(buffer);
  const listed = local.map((f) => {
    const p = pages[f.page - 1];
    return { ...f, box: p ? frac(p, viewBoxOf(p, f)) : [0, 0, 0, 0] };
  });
  const model = retry ? MODELS.retry : MODELS.standard;
  let asked;
  try { asked = await ask(buffer, filename, model, PROMPT(listed)); } catch (e) {
    console.error('[forms] AI read failed:', e?.message);
    throw Object.assign(new Error('The AI could not read this form just now. Try again in a minute.'), { status: 502 });
  }
  const { answer } = asked;
  const byId = new Map((answer.fields || []).map((a) => [a.id, a]));
  const sourceOf = (a) => (SOURCE_KEYS.includes(a?.source) ? a.source : null);
  const choice = (a) => ['checkbox', 'radio'].includes(a?.type);
  const fields = [];
  for (const f of local) {
    const a = byId.get(f.id);
    if (!a) { fields.push(f); continue; }
    if (a.is_blank === false && f.kind !== 'pdf_field') continue;
    const fixedType = f.field_type === 'radio' || (f.kind === 'pdf_field' && f.field_type === 'checkbox');
    const fieldType = fixedType ? f.field_type : (TYPES.includes(a.type) ? a.type : f.field_type);
    fields.push({ ...f, label: clean(a.label) || f.label, section: clean(a.section), field_type: fieldType,
      source: sourceOf(a), ai_source: sourceOf(a), option: choice({ type: fieldType }) ? (clean(a.option) || f.option || null) : null,
      group: choice({ type: fieldType }) ? (clean(a.group) || null) : null, confidence: SURE[a.sure] ?? 0.7, found_by: 'ai' });
  }
  const used = new Set();
  for (const f of local) {
    const p = pages[f.page - 1];
    if (!p || !['checkbox', 'radio'].includes(f.field_type)) continue;
    const vb = viewBoxOf(p, f);
    for (const q of p.sq || []) if (q.x + q.w / 2 >= vb.x0 - 3 && q.x + q.w / 2 <= vb.x1 + 3 && q.y + q.w / 2 >= vb.y0 - 3 && q.y + q.w / 2 <= vb.y1 + 3) used.add(q);
  }
  let n = 0;
  for (const m of answer.missed || []) {
    const p = pages[(Number(m.page) || 1) - 1];
    const label = clean(m.label);
    if (!p || !label) continue;
    const box = choice(m) ? placeBox(p, m, used, m.option) : placeText(p, m);
    if (!box) continue;
    const { snapped, ...place } = box;
    const clash = fields.some((f) => f.page === p.page && Math.abs(f.y - place.y) < 6
      && Math.min(f.x + (f.w || 0), place.x + place.w) - Math.max(f.x, place.x) > 0.5 * Math.min(f.w || 1, place.w));
    if (clash) continue;
    fields.push({ id: `a${(n += 1)}`, kind: 'blank', label, section: clean(m.section), page: p.page, ...place, rot: p.rotate,
      field_type: TYPES.includes(m.type) ? m.type : 'text', source: sourceOf(m), ai_source: sourceOf(m),
      option: choice(m) ? clean(m.option) || null : null, group: choice(m) ? clean(m.group) || null : null,
      confidence: Math.min(SURE[m.sure] ?? 0.7, choice(m) && !snapped ? 0.6 : 1), found_by: 'ai' });
  }
  const tables = (answer.tables || []).map((t) => {
    const p = pages[(Number(t.page) || 1) - 1];
    return p ? tableOf(p, t) : null;
  }).filter((t) => t && t.rows.length && t.columns.length);
  const title = clean(answer.title).slice(0, 110);
  return { title: (title === title.toUpperCase() ? title.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/'S\b/g, "'s") : title) || null, form_kind: answer.form_kind === 'list' ? 'list' : 'customer',
    fields, tables, model: asked.model, usage: asked.usage };
}
