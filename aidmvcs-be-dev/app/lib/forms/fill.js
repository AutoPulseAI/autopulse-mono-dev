import { PDFDocument, PDFRef, StandardFonts, degrees, rgb } from 'pdf-lib';
import { ticks } from './sources.js';
import { coveredWords, findBoxes, placeInBoxes, readPages } from './layout.js';

const EXTRA = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', ı: 'i', Ŀ: 'L', ŀ: 'l', ŉ: 'n', Ŧ: 'T', ŧ: 't' };

export function printable(font, value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const ok = (s) => { try { font.encodeText(s); return true; } catch { return false; } };
  if (ok(text)) return text;
  let out = ''; let lost = 0;
  for (const ch of text) {
    if (ok(ch)) { out += ch; continue; }
    const plain = (EXTRA[ch] || ch.normalize('NFD').replace(/[̀-ͯ]/g, ''));
    if (plain && plain !== ch && ok(plain)) out += plain; else lost += 1;
  }
  return lost ? '' : out.replace(/\s+/g, ' ').trim();
}

function fit(font, text, size, width) {
  let s = size;
  while (s > 6 && width && font.widthOfTextAtSize(text, s) > width) s -= 0.5;
  let t = text;
  while (t.length > 1 && width && font.widthOfTextAtSize(t, s) > width) t = t.slice(0, -1);
  return { text: t, size: s };
}

function wrap(font, text, size, width, height) {
  for (let s = size; s >= 6; s -= 0.5) {
    const lines = []; let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, s) <= width) line = next;
      else { if (line) lines.push(line); line = word; }
    }
    if (line) lines.push(line);
    if (lines.length * s * 1.15 <= height && lines.every((l) => font.widthOfTextAtSize(l, s) <= width)) return { lines, size: s };
  }
  return null;
}

function shift(x, y, rot, along, up) {
  const a = (rot * Math.PI) / 180;
  return [x + along * Math.cos(a) - up * Math.sin(a), y + along * Math.sin(a) + up * Math.cos(a)];
}

export const EXPORT_MARK = 'autopulse-filled-copy';

export const HAND_ONLY = ['signature', 'initials', 'checkbox', 'radio'];

export async function fillForm(buffer, fields, values, { preview = false, describe = (k) => k, overrides = {}, ink = null, pages: knownPages = null } = {}) {
  const navy = ink ? rgb(...ink) : rgb(0.05, 0.05, 0.3);
  const doc = await PDFDocument.load(buffer, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = fields.some((f) => f.field_type === 'replace' && f.bold) ? await doc.embedFont(StandardFonts.HelveticaBold) : null;
  const pages = doc.getPages();
  const form = doc.getForm();
  try { if (form.hasXFA()) form.deleteXFA(); } catch { }
  let filled = 0; const empty = []; const unprintable = []; const notes = [];
  const note = (f, issue) => notes.push({ id: f.id, label: f.label, issue });
  let geo = null;
  if (knownPages) geo = knownPages;
  else if (!preview && fields.some((f) => f.kind !== 'pdf_field' && f.field_type !== 'replace' && !f.cells)) { try { geo = await readPages(buffer); } catch { geo = null; } }
  const boxes = preview || !geo ? new Map() : await findBoxes(buffer, fields.filter((f) => !f.cells), geo);
  for (const f of fields) if (Array.isArray(f.cells) && f.cells.length >= 3) boxes.set(f.id, f.cells.map(([x0, x1]) => ({ x0, x1 })));
  const covers = (f, x, y, width, size) => {
    const words = f.kind === 'pdf_field' ? null : coveredWords(geo?.[f.page - 1], f, x, y, width, size);
    if (words) note(f, `prints over the form's words "${words}"`);
  };
  for (const [i, f] of fields.entries()) {
    const page = pages[f.page - 1];
    const rot = Number(f.rot) || 0;
    if (f.field_type === 'replace') {
      if (!page) continue;
      const w = Math.max(6, f.w || 60); const h = Math.max(6, f.h || 12);
      page.drawRectangle({ x: f.x, y: f.y, width: w, height: h, color: rgb(1, 1, 1) });
      const raw = f.source ? (preview ? `[${describe(f.source)}]` : values[f.source]) : f.text;
      const face = f.bold && boldFont ? boldFont : font;
      const value = printable(face, raw);
      if (!value) continue;
      const { text, size } = fit(face, value, f.font_size || Math.min(h * 0.75, 28), w - 2);
      page.drawText(text, { x: f.x + (w - face.widthOfTextAtSize(text, size)) / 2, y: f.y + (h - size * 0.72) / 2, size, font: face, color: rgb(0, 0, 0) });
      continue;
    }
    if (preview) {
      if (!page) continue;
      const auto = f.source && f.fill_policy !== 'person';
      const tag = printable(font, `${i + 1}. ${auto ? describe(f.source) : 'left blank'}`);
      const w = Math.max(20, f.w || 60); const h = Math.max(8, (f.kind === 'pdf_field' ? f.h : f.size + 3) || 10);
      const [bx, by] = f.kind === 'pdf_field' ? [f.x, f.y] : shift(f.x, f.y, rot, -1, -2);
      const color = auto ? rgb(0.1, 0.35, 0.85) : rgb(0.9, 0.5, 0.1);
      page.drawRectangle({ x: bx, y: by, width: w, height: h, borderColor: color, borderWidth: 0.8, opacity: 0, borderOpacity: 0.9,
        rotate: degrees(f.kind === 'pdf_field' ? 0 : rot) });
      const { text, size } = fit(font, tag, Math.min(8, h - 1), w - 2);
      const [tx, ty] = f.kind === 'pdf_field' ? [f.x + 2, f.y + Math.max(1, (h - size) / 2)] : [f.x, f.y];
      page.drawText(text, { x: tx, y: ty, size, font, color, rotate: degrees(f.kind === 'pdf_field' ? 0 : rot) });
      continue;
    }
    if (['checkbox', 'radio'].includes(f.field_type)) {
      if (!ticks(f, values)) continue;
      if (f.kind === 'pdf_field') {
        try {
          if (f.field_type === 'radio') form.getRadioGroup(f.pdf_field).select(f.pdf_option || f.option);
          else form.getCheckBox(f.pdf_field).check();
          filled += 1;
        } catch { continue; }
        continue;
      }
      if (!page) continue;
      const side = Math.max(5, Math.min(f.w || 8, f.h || 8));
      const size = side * 0.95;
      page.drawText('X', { x: f.x + (side - font.widthOfTextAtSize('X', size)) / 2, y: f.y + side * 0.15, size, font, color: navy });
      filled += 1;
      continue;
    }
    const typed = !HAND_ONLY.includes(f.field_type) && Object.hasOwn(overrides || {}, f.id);
    if (!typed && (!f.source || f.fill_policy === 'person')) continue;
    const raw = String(typed ? overrides[f.id] : values[f.source] ?? '').trim();
    if (!raw) { if (!typed) empty.push(f.label); continue; }
    let value = printable(font, raw);
    if (!value) { unprintable.push(f.label); note(f, 'has letters the form font cannot print'); continue; }
    if (f.cleared_field) { try { form.getTextField(f.cleared_field).setText(''); } catch { } }
    const cells = boxes.get(f.id);
    const placed = cells && page ? placeInBoxes(font, f, value, cells) : null;
    if (placed) {
      if (f.kind === 'pdf_field') { try { form.getTextField(f.pdf_field).setText(''); } catch { } }
      const y = f.kind === 'pdf_field' ? f.y + Math.max(1, ((f.h || 12) - placed.size * 0.72) / 2)
        : (f.h || 0) > placed.size * 1.6 ? f.y - 2 + ((f.h || 0) - placed.size * 0.72) / 2 : f.y;
      for (const d of placed.draws) page.drawText(d.text, { x: d.x, y, size: placed.size, font, color: navy });
      if (!placed.crowded) covers(f, placed.draws[0].x, y, placed.draws.at(-1).x + font.widthOfTextAtSize(placed.draws.at(-1).text, placed.size) - placed.draws[0].x, placed.size);
      if (placed.crowded) note(f, `${value.replace(/\s+/g, '').length} characters but only ${cells.length} boxes`);
      else if (placed.size < 6.5) note(f, 'small print to fit the boxes');
      filled += 1;
      continue;
    }
    if (f.kind === 'pdf_field') {
      try {
        const field = form.getTextField(f.pdf_field);
        const max = field.getMaxLength();
        if (max && value.length > max) note(f, `cut to ${max} characters`);
        if (max) value = value.slice(0, max);
        field.setText(value); filled += 1;
      } catch { }
      continue;
    }
    if (!page) continue;
    if (f.comb > 1 && !rot) {
      const cell = ((f.w || 0) + 2) / f.comb;
      const size = Math.min(f.size || 10, cell * 0.9);
      if (value.length > f.comb) note(f, `${value.length} characters but only ${f.comb} boxes`);
      [...value.slice(0, f.comb)].forEach((ch, k) => {
        page.drawText(ch, { x: f.x - 2 + cell * k + (cell - font.widthOfTextAtSize(ch, size)) / 2, y: f.y, size, font, color: navy });
      });
      filled += 1;
      continue;
    }
    let { text, size } = fit(font, value, f.size || 10, f.w);
    const tall = (f.h || 0) >= 2 * 7 * 1.15 && f.h > (f.size || 10) * 1.6;
    if ((text !== value || size < 7) && tall && !rot) {
      const lines = wrap(font, value, Math.min(f.size || 10, f.h * 0.5), f.w, f.h);
      if (lines) {
        lines.lines.forEach((l, k) => page.drawText(l, { x: f.x, y: f.y + f.h - lines.size * (k + 1) * 1.15 + lines.size * 0.2, size: lines.size, font, color: navy }));
        filled += 1;
        continue;
      }
    }
    if (text !== value) note(f, `cut: "${value}" does not fit, printed "${text}"`);
    else if (size < 7) note(f, 'very small print to fit');
    page.drawText(text, { x: f.x, y: f.y, size, font, color: navy, rotate: degrees(rot) });
    if (!rot) covers(f, f.x, f.y, font.widthOfTextAtSize(text, size), size);
    filled += 1;
  }
  if (!preview) {
    try { form.updateFieldAppearances(font); form.flatten(); } catch { }
    for (const page of pages) {
      const annots = page.node.Annots();
      for (let i = (annots?.size() || 0) - 1; i >= 0; i -= 1) {
        const r = annots.get(i);
        if (r instanceof PDFRef && !doc.context.lookup(r)) annots.remove(i);
      }
    }
  }
  if (!preview) doc.setKeywords([EXPORT_MARK]);
  return { pdf: Buffer.from(await doc.save()), filled, empty, unprintable, notes };
}
