import { clean, readPages } from './detect.js';
export { readPages };

const ONE_PER_BOX = /(^|\.)(vin|zip|state)$/;
const VIN = /(^|\.)vin$/;

function dividers(p, vx, vy, w, size) {
  const a = vy + size * 0.2; const b = vy + size * 0.5;
  const segs = p.v.filter((s) => s.x > vx - 6 && s.x < vx + w + 8 && s.y1 - s.y0 >= 2 && s.y1 - s.y0 <= 60 && s.y0 <= b && s.y1 >= a)
    .sort((m, n) => m.x - n.x);
  const out = [];
  for (const s of segs) if (!out.length || s.x - out[out.length - 1].x > 4) out.push(s);
  return out;
}

export function coveredWords(p, f, x, y, width, size) {
  if (!p || p.rotate) return null;
  const [vx, vy] = p.toView(x, y);
  const top = vy + size * 0.72;
  const hits = p.items.filter((it) => {
    const t = clean(it.str);
    if (!t) return false;
    const over = Math.min(vx + width, it.x + it.w) - Math.max(vx, it.x);
    const up = Math.min(top, it.y + it.size * 0.7) - Math.max(vy, it.y);
    return over > Math.min(4, it.w * 0.3) && up > Math.min(size, it.size) * 0.35;
  });
  return hits.length ? hits.map((it) => clean(it.str)).join(' ').slice(0, 40) : null;
}

export async function findBoxes(buffer, fields, pagesIn) {
  const want = fields.filter((f) => f.field_type !== 'replace' && !['checkbox', 'radio', 'signature', 'initials'].includes(f.field_type)
    && !(Number(f.rot) || 0) && f.w > 20);
  const boxes = new Map();
  if (!want.length) return boxes;
  let pages = pagesIn;
  if (!pages) { try { pages = await readPages(buffer); } catch { return boxes; } }
  for (const f of want) {
    const p = pages[f.page - 1];
    if (!p || p.rotate) continue;
    const [vx, vy] = p.toView(f.x, f.y);
    const h = f.h || f.size || 10;
    const segs = dividers(p, vx, vy, f.w, f.size || Math.min(10, h));
    if (segs.length < 4) continue;
    const xs = segs.map((s) => s.x);
    const top = Math.min(vy + h + 2, median(segs.map((s) => s.y1)) + 1);
    const printed = (a, b) => p.items.some((it) => clean(it.str) && it.x + it.w / 2 > a && it.x + it.w / 2 < b && it.y >= vy - 3 && it.y + it.size * 0.35 <= top);
    let cells = [];
    for (let i = 1; i < xs.length; i += 1) {
      const [a, b] = [xs[i - 1], xs[i]];
      if (b - a < 3 || (a + b) / 2 < vx - 2 || printed(a, b)) continue;
      cells.push({ x0: a, x1: b });
    }
    if (cells.length < 3) continue;
    if (VIN.test(f.source || '')) cells = completeGrid(cells, vx, f.w, printed);
    const dx = f.x - vx;
    boxes.set(f.id, cells.map((c) => ({ x0: c.x0 + dx, x1: c.x1 + dx })));
  }
  return boxes;
}

const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };

function completeGrid(cells, x, w, printed) {
  const m = median(cells.map((c) => c.x1 - c.x0));
  if (!m) return cells;
  const out = [];
  for (const c of cells) {
    const k = Math.round((c.x1 - c.x0) / m);
    if (k >= 2 && (c.x1 - c.x0) / m >= 1.6) for (let i = 0; i < k; i += 1) out.push({ x0: c.x0 + ((c.x1 - c.x0) * i) / k, x1: c.x0 + ((c.x1 - c.x0) * (i + 1)) / k });
    else out.push(c);
  }
  const start = x - 1.3 * m; const end = x + (w || 0) + 1.3 * m;
  while (out.length < 17 && out[0].x0 - m >= start && !printed(out[0].x0 - m, out[0].x0)) out.unshift({ x0: out[0].x0 - m, x1: out[0].x0 });
  while (out.length < 17 && out[out.length - 1].x1 + m <= end && !printed(out[out.length - 1].x1, out[out.length - 1].x1 + m)) out.push({ x0: out[out.length - 1].x1, x1: out[out.length - 1].x1 + m });
  return out;
}

export function placeInBoxes(font, f, value, cells) {
  const size0 = f.size || Math.min(10, (f.h || 10) * 0.8);
  const chars = [...value.replace(/\s+/g, '')];
  const parts = value.split(/[^A-Za-z0-9@.]+/).filter(Boolean);
  const cellW = median(cells.map((c) => c.x1 - c.x0));
  const fitSize = (pieces, slots) => pieces.reduce((s, t, i) => {
    const room = (slots[i].x1 - slots[i].x0) * 0.86;
    const wAt1 = font.widthOfTextAtSize(t, 1) || 1;
    return Math.min(s, room / wAt1);
  }, size0);
  const vin = VIN.test(f.source || '');
  const widths = cells.map((c) => c.x1 - c.x0);
  const mean = widths.reduce((x, y) => x + y, 0) / widths.length;
  const regular = Math.sqrt(widths.reduce((x, w) => x + (w - mean) ** 2, 0) / widths.length) / (mean || 1) < 0.35;
  if (!vin && !regular) return null;
  const narrow = cellW <= 3.2 * size0;
  if (chars.length <= cells.length && (vin || (narrow && ONE_PER_BOX.test(f.source || '')) || (narrow && chars.length >= cells.length - 1))) {
    const slots = cells.slice(0, chars.length);
    const size = Math.max(5, fitSize(chars, slots));
    return { size, draws: chars.map((ch, i) => ({ text: ch, x: slots[i].x0 + (slots[i].x1 - slots[i].x0 - font.widthOfTextAtSize(ch, size)) / 2 })) };
  }
  if (parts.length === cells.length && parts.length > 1) {
    const size = fitSize(parts, cells);
    if (size >= 5) return { size, draws: parts.map((t, i) => ({ text: t, x: cells[i].x0 + (cells[i].x1 - cells[i].x0 - font.widthOfTextAtSize(t, size)) / 2 })) };
  }
  if (vin) {
    const counts = share(chars.length, cells.map((c) => c.x1 - c.x0));
    const slots = []; let k = 0;
    cells.forEach((c, i) => {
      const step = (c.x1 - c.x0) / (counts[i] || 1);
      for (let j = 0; j < counts[i]; j += 1) slots.push({ x0: c.x0 + step * j, x1: c.x0 + step * (j + 1), ch: chars[k++] });
    });
    const size = Math.max(5, fitSize(slots.map((s) => s.ch), slots));
    return { size, crowded: true, boxes: cells.length, draws: slots.map((s) => ({ text: s.ch, x: s.x0 + (s.x1 - s.x0 - font.widthOfTextAtSize(s.ch, size)) / 2 })) };
  }
  return null;
}

function share(n, widths) {
  const total = widths.reduce((a, b) => a + b, 0) || 1;
  const raw = widths.map((w) => (n * w) / total);
  const counts = raw.map((r) => Math.max(n >= widths.length ? 1 : 0, Math.floor(r)));
  let left = n - counts.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; left > 0; i = (i + 1) % order.length) { counts[order[i][1]] += 1; left -= 1; }
  while (left < 0) { const i = counts.indexOf(Math.max(...counts)); counts[i] -= 1; left += 1; }
  return counts;
}
