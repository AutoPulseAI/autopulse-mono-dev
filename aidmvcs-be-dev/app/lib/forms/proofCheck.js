import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile as readDisk, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import FormTemplate from '../../models/FormTemplate.js';
import { readPagesWithScans } from './scanGeometry.js';
import { findBoxes } from './layout.js';
import { API_URL, MODELS, aiAvailable, frac, key, placeBox, placeText, viewBoxOf } from './aiRead.js';
import { HAND_ONLY, fillForm } from './fill.js';
import { SOURCES, sampleSets, sourceLabel } from './sources.js';
import { readFile } from './storage.js';
import { getDealerTimezone } from '../reporting/time.js';

const run = promisify(execFile);
const ROUNDS = 2;
const MAX_PAGES = 8;
const CHECK_LIMIT_MS = 20 * 60 * 1000;
const INK = [0, 0.3, 1];
const SOURCE_KEYS = SOURCES.map((s) => s.key);
const PROBLEMS = ['wrong_place', 'overlaps_print', 'outside_space', 'cut_or_cramped', 'needs_two_lines', 'should_be_one_per_box', 'wrong_data', 'not_a_blank', 'other'];
const MOVABLE = ['wrong_place', 'overlaps_print', 'outside_space', 'cut_or_cramped', 'needs_two_lines', 'should_be_one_per_box'];

const num = { type: 'number' };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const SCHEMA = obj({
  fields: { type: 'array', items: obj({ id: { type: 'string' }, verdict: { type: 'string', enum: ['ok', 'problem'] },
    problem: { type: 'string', enum: ['', ...PROBLEMS] }, note: { type: 'string' },
    has_target: { type: 'boolean' }, page: { type: 'integer' }, x0: num, y0: num, x1: num, y1: num,
    source: { type: 'string', enum: ['', ...SOURCE_KEYS] } }) },
  missing: { type: 'array', items: obj({ page: { type: 'integer' }, label: { type: 'string' }, source: { type: 'string', enum: SOURCE_KEYS },
    x0: num, y0: num, x1: num, y1: num }) },
});

const keyList = SOURCES.map((s) => `- ${s.key}: ${s.group}, ${s.label}`).join('\n');

const RULES = `These pictures are a car dealership's paper form, printed by our CRM as a test with made-up customer data.
Everything our CRM printed is in BRIGHT BLUE (fillable boxes of the PDF may show it in black inside the box). The rest is the
dealership's own printed form. You are the proof reader: for every blank below, look at where its value landed and judge it
like a person checking the printout before it goes to a customer.

A value is right when it sits inside the writing space meant for it (on its line, inside its box or table cell), does not
touch or cover printed words or lines, is not cut off or squeezed when the space has room, and is the data the space asks for.
When the space is a row of small boxes (one character per box, like a VIN), each character must be in its own box.

For each blank return:
- verdict: ok, or problem.
- problem (when verdict is problem): wrong_place (it belongs in another space), overlaps_print (covers printed words or
  lines), outside_space (sticks out of its line, box or cell), cut_or_cramped (text cut off or tiny though there is room), needs_two_lines (a tall area or two lines where the value
  should wrap),
  should_be_one_per_box (characters must go one per box), wrong_data (this space asks for other data), not_a_blank (not a
  place to write at all), other. Else "".
- note: a few plain words a dealership manager understands ("the VIN runs over the box lines"); else "".
- has_target, page, x0, y0, x1, y1: for wrong_place, overlaps_print, outside_space, cut_or_cramped, needs_two_lines and should_be_one_per_box,
  the whole writing space where the value belongs (for boxes: from the first to the last box of the row), as fractions 0 to 1
  of the page width and height from the top left corner, with has_target true. Otherwise has_target false and zeros.
- source: for wrong_data, the CRM data the space asks for from the list below; else "".
Return every blank listed, with its id. Judge only what you see.

missing: writing spaces left EMPTY on the test print that clearly ask for data in the CRM list (the vehicle's year, make,
model, VIN boxes, stock number, color, mileage, the buyer's name, address, phone, email, the trade-in's details, the
salesperson, today's date beside "Date"). Give its page, a short name, the CRM data, and the whole writing space
(x0, y0 top left, x1, y1 bottom right, fractions of the page). Never list signatures, initials, prices, fees, taxes,
payments, SSN, date of birth, licence, insurance, bank or credit spaces, or spaces the customer or staff must decide.

CRM data:
${keyList}`;

const ROWS = (rows) => `Blanks (id | page | place now as x0,y0,x1,y1 fractions from the top left | name | fills with | printed | our printer says):
${rows.join('\n')}`;

async function render(pdf, wanted) {
  const dir = await mkdtemp(path.join(tmpdir(), 'formproof-'));
  try {
    await writeFile(path.join(dir, 'f.pdf'), pdf);
    const out = [];
    for (const n of wanted) {
      await run('pdftoppm', ['-f', String(n), '-l', String(n), '-scale-to-x', '1600', '-scale-to-y', '-1', '-png', '-singlefile',
        path.join(dir, 'f.pdf'), path.join(dir, `p${n}`)], { timeout: 60000 });
      out.push({ page: n, png: await readDisk(path.join(dir, `p${n}.png`)) });
    }
    return out;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function ask(images, rows, model = MODELS.standard) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 300000);
  try {
    const res = await fetch(API_URL, { method: 'POST', signal: ctrl.signal,
      headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, reasoning: { effort: 'medium' }, prompt_cache_key: 'form-proof',
        text: { format: { type: 'json_schema', name: 'form_proof', strict: true, schema: SCHEMA } },
        input: [{ role: 'user', content: [
          { type: 'input_text', text: RULES },
          ...images.flatMap((im) => [{ type: 'input_text', text: `Page ${im.page}:` },
            { type: 'input_image', image_url: `data:image/png;base64,${im.png.toString('base64')}`, detail: 'high' }]),
          { type: 'input_text', text: ROWS(rows) }] }] }) });
    if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    const out = (data.output || []).flatMap((o) => o.content || []).find((c) => c.type === 'output_text')?.text;
    return { answer: JSON.parse(out || '{}'), usage: data.usage || null, model: data.model || model };
  } finally { clearTimeout(timer); }
}

const overlapsAny = (fields, page, place) => fields.find((f) => f.page === page && f.kind !== 'pdf_field' && Math.abs(f.y - place.y) < 6
  && Math.min(f.x + (f.w || 0), place.x + place.w) - Math.max(f.x, place.x) > 0.5 * Math.min(f.w || 1, place.w));

function addMissing(fields, missing, pages, log) {
  let n = 0;
  for (const m of missing || []) {
    const p = pages[(Number(m.page) || 1) - 1];
    if (!p || p.rotate || !SOURCE_KEYS.includes(m.source)) { m.skipped = 'no page or unknown data'; continue; }
    const place = placeText(p, m);
    if (!place) { m.skipped = 'no writing line found there'; continue; }
    let hit = overlapsAny(fields, p.page, place);
    if (hit && !hit.corrected && hit.kind !== 'pdf_field' && hit.source !== m.source && place.x - hit.x >= 30 && hit.x + (hit.w || 0) > place.x) {
      log.push({ id: hit.id, label: hit.label, what: `shortened to make room for ${sourceLabel(m.source)}` });
      Object.assign(hit, { w: place.x - hit.x - 4, proof_fixed: true }); delete hit.cells;
      hit = null;
    }
    if (hit && (hit.corrected || (hit.source && hit.fill_policy !== 'person') || HAND_ONLY.includes(hit.field_type) || hit.field_type !== 'text')) { m.skipped = `taken by ${hit.id}`; continue; }
    if (hit) {
      Object.assign(hit, { source: m.source, ai_source: m.source, fill_policy: 'automatic', proof_fixed: true });
      log.push({ id: hit.id, label: hit.label, what: `now fills with ${sourceLabel(m.source)}` });
    } else {
      let id; do { id = `p${(n += 1)}`; } while (fields.some((f) => f.id === id));
      const label = String(m.label || sourceLabel(m.source)).replace(/\s+/g, ' ').trim().slice(0, 80);
      fields.push({ id, kind: 'blank', label, page: p.page, ...place, rot: 0, field_type: 'text', context: 'buyer', source: m.source,
        ai_source: m.source, fill_policy: 'automatic', confidence: 0.9, found_by: 'proof', proof_fixed: true });
      log.push({ id, label, what: `added, fills with ${sourceLabel(m.source)}` });
    }
  }
}

const judged = (f) => f.field_type !== 'replace' && !HAND_ONLY.includes(f.field_type) && f.source && f.fill_policy !== 'person';
const round3 = (n) => Math.round(n * 1000) / 1000;

function move(f, a, pages) {
  if (!a.has_target) return null;
  const p = pages[(Number(a.page) || f.page) - 1];
  if (!p || p.rotate) return null;
  const rect = { x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 };
  if (f.field_type === 'checkbox' || f.field_type === 'radio') {
    const box = placeBox(p, rect, new Set(), f.option);
    return box ? { page: p.page, x: box.x, y: box.y, w: box.w, h: box.h, size: box.size } : null;
  }
  const place = placeText(p, rect);
  if (!place) return null;
  const two = a.problem === 'needs_two_lines';
  const same = f.page === p.page && Math.abs(place.x - f.x) < 1.5 && Math.abs(place.y - f.y) < 1.5 && Math.abs(place.w - (f.w || 0)) < 2 && !two;
  if (same) return null;
  const out = { page: p.page, ...place, ...(two ? { multiline: true } : { h: Math.max(place.size + 2, Math.min(place.h, place.size * 1.4)) }) };
  if (f.kind === 'pdf_field') return { ...out, kind: 'blank', cleared_field: f.pdf_field, pdf_field: undefined };
  return out;
}

async function localNotes(buffer, fields, sets, pages) {
  const notes = new Map();
  for (const set of sets) {
    const { notes: found } = await fillForm(buffer, fields, set.values, { pages });
    for (const n of found) {
      const list = notes.get(n.id) || [];
      if (!list.some((x) => x.endsWith(n.issue))) list.push(`${set.name} values: ${n.issue}`);
      notes.set(n.id, list);
    }
  }
  return notes;
}

export function cellsFor(buffer, fields, pages) {
  return findBoxes(buffer, fields.filter((f) => !HAND_ONLY.includes(f.field_type) && f.field_type !== 'replace'), pages);
}

export async function checkProof(buffer, start, { tz } = {}) {
  const sets = sampleSets(tz);
  const values = sets[0].values;
  let fields = start.map((f) => ({ ...f }));
  const log = []; const usage = []; const answers = [];
  const pages = await readPagesWithScans(buffer);
  const withCells = async (list) => {
    const found = await cellsFor(buffer, list.filter((f) => !f.cells), pages);
    return list.map((f) => (found.has(f.id) ? { ...f, cells: found.get(f.id).map((c) => [Math.round(c.x0 * 10) / 10, Math.round(c.x1 * 10) / 10]) } : f));
  };
  fields = await withCells(fields);
  let left = [];
  let model = MODELS.standard;
  for (let round = 0; round <= ROUNDS; round += 1) {
    const filled = await fillForm(buffer, fields, values, { ink: INK, pages });
    const notes = await localNotes(buffer, fields, sets, pages);
    const list = fields.filter(judged);
    const wanted = [...new Set([...list.map((f) => f.page), ...pages.map((p) => p.page)])].sort((a, b) => a - b).slice(0, MAX_PAGES);
    const images = await render(filled.pdf, wanted);
    const rows = list.filter((f) => wanted.includes(f.page)).map((f) => {
      const p = pages[f.page - 1];
      const box = p ? frac(p, viewBoxOf(p, f)).map(round3).join(',') : '?';
      return `${f.id} | ${f.page} | ${box} | ${f.label || ''} | ${sourceLabel(f.source)} | ${values[f.source] ?? ''} | ${(notes.get(f.id) || ['fits']).join('; ')}`;
    });
    model = round === ROUNDS ? MODELS.retry : MODELS.standard;
    const asked = await ask(images, rows, model);
    answers.push({ round, model: asked.model, missing: asked.answer.missing || [] });
    usage.push(asked.usage);
    const problems = (asked.answer.fields || []).filter((a) => a.verdict === 'problem' && list.some((f) => f.id === a.id));
    const before = log.length;
    if (round < ROUNDS) { fields = fields.map((f) => ({ ...f })); addMissing(fields, asked.answer.missing, pages, log); }
    const added = log.length - before;
    if (!problems.length && !added) return { fields: await withCells(fields), status: log.length ? 'fixed' : 'passed', fixed: log, left: [], usage, answers, model: asked.model };
    left = problems;
    if (round === ROUNDS) break;
    let changed = 0;
    fields = fields.map((f) => {
      const a = problems.find((x) => x.id === f.id);
      if (!a || f.corrected) return f;
      if (a.problem === 'wrong_data' && SOURCE_KEYS.includes(a.source) && a.source !== f.source) {
        changed += 1; log.push({ id: f.id, label: f.label, what: `now fills with ${sourceLabel(a.source)}` });
        return { ...f, source: a.source, ai_source: a.source, fill_policy: 'automatic', proof_fixed: true };
      }
      if (a.problem === 'not_a_blank' && f.source && fields.some((o) => o.id !== f.id && o.page === f.page && o.source === f.source && Math.abs(o.y - f.y) < 8)) {
        changed += 1; log.push({ id: f.id, label: f.label, what: `no longer filled, ${sourceLabel(f.source)} already prints beside it` });
        return { ...f, source: null, ai_source: null, fill_policy: 'person', proof_fixed: true };
      }
      if (!MOVABLE.includes(a.problem)) return f;
      const place = move(f, a, pages);
      if (!place) return f;
      changed += 1; log.push({ id: f.id, label: f.label, what: a.note || a.problem.replace(/_/g, ' ') });
      const { cells: _old, ...rest } = f;
      return { ...rest, ...place, proof_fixed: true };
    });
    fields = await withCells(fields);
    if (!changed && !added) break;
  }
  fields = await withCells(fields);
  return { fields, status: 'needs_review', fixed: log, left: left.map((a) => ({ id: a.id, problem: a.problem, note: a.note })), usage, answers, model };
}

const waiting = new Map();
let working = null;

export function queueProof(templateId, opts = {}) {
  if (!aiAvailable()) return;
  waiting.set(String(templateId), opts);
  if (working) return;
  working = (async () => {
    while (waiting.size) {
      const [id, o] = waiting.entries().next().value;
      waiting.delete(id);
      await proofOne(id, o).catch((e) => console.error('[forms] proof check', id, e?.message));
    }
  })().finally(() => { working = null; });
}

const sig = (fields) => JSON.stringify((fields || []).map((f) => (f?.toObject ? f.toObject() : f))
  .map((f) => [f.id, f.page, f.x, f.y, f.w, f.h, f.source ?? null, f.fill_policy ?? null, f.label ?? null, f.field_type ?? null, Boolean(f.corrected)]));

async function proofOne(id) {
  const t = await FormTemplate.findOne({ _id: id, deleted_at: null }).lean();
  const v = t?.versions?.find((x) => x.version === t.current_version);
  if (!v?.source_file_id || !Array.isArray(v.fields)) return;
  const stamp = sig(v.fields);
  await FormTemplate.updateOne({ _id: id, 'versions.version': v.version }, { $set: { 'versions.$.proof': { status: 'checking', at: new Date() } } });
  let res;
  let timer;
  try {
    const tz = await getDealerTimezone(t.dealer_id).catch(() => undefined);
    res = await Promise.race([checkProof(await readFile(v.source_file_id), v.fields, { tz }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('form check took longer than 20 minutes')), CHECK_LIMIT_MS); })]);
  } catch (e) {
    await FormTemplate.updateOne({ _id: id, 'versions.version': v.version },
      { $set: { 'versions.$.proof': { status: 'error', at: new Date(), error: String(e?.message || e).slice(0, 300) } } });
    return;
  } finally { clearTimeout(timer); }
  const now = await FormTemplate.findOne({ _id: id, deleted_at: null });
  const cur = now?.versions.find((x) => x.version === v.version);
  if (!now || now.current_version !== v.version || sig(cur.fields) !== stamp) {
    await FormTemplate.updateOne({ _id: id, 'versions.version': v.version, 'versions.proof.status': 'checking' }, { $unset: { 'versions.$.proof': '' } });
    return;
  }
  const left = new Map(res.left.map((a) => [a.id, a]));
  cur.fields = res.fields.map((f) => {
    const a = left.get(f.id);
    const { proof_issue: _drop, ...rest } = f;
    if (!a) return rest;
    return { ...rest, proof_issue: a.note || a.problem.replace(/_/g, ' '), ...(f.corrected ? {} : { confidence: Math.min(f.confidence ?? 1, 0.6) }) };
  });
  cur.proof = { status: res.status, at: new Date(), rounds: res.usage.length, fixed: res.fixed, left: res.left, model: res.model || MODELS.standard,
    usage: res.usage.filter(Boolean).reduce((s, u) => ({ input: s.input + (u.input_tokens || 0), output: s.output + (u.output_tokens || 0) }), { input: 0, output: 0 }) };
  now.markModified('versions');
  now.history.push({ by: null, by_name: 'AutoPulse form checker', action: 'proof checked',
    detail: res.status === 'passed' ? 'every value lands right' : `${res.fixed.length} placed again${res.left.length ? `, ${res.left.length} to check` : ''}` });
  await now.save();
}

const unproofed = (t) => {
  const v = (t.versions || []).find((x) => x.version === t.current_version);
  const stale = v?.proof?.status === 'checking' && Date.now() - new Date(v.proof.at).getTime() > CHECK_LIMIT_MS + 10 * 60 * 1000;
  return v?.source_file_id && v.read_by?.how === 'ai' && (!v.proof || stale);
};

export function proofOldForms(templates) {
  for (const t of templates.filter(unproofed)) queueProof(t._id);
}
