import { createHash } from 'node:crypto';
import { PDFCheckBox, PDFDocument, PDFName, PDFRadioGroup, PDFTextField } from 'pdf-lib';
import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import { guessName } from './naming.js';
import { CHECKABLE, DL_NUMBER, DL_STATE } from './sources.js';

export const MAX_BYTES = 15 * 1024 * 1024;
const BLANK_RUN = /_{3,}/g;

const RULES = [
  [/\bmiddle (name|initial)\b|^mi$/, 'customer.middle_name'],
  [/\b(sign|signature|initial|initials)\b/, null],
  [/\bco ?(buyer|purchaser|applicant|signer)\b.*\b(d ?o ?b|date of birth|birth ?date)\b/, 'co_buyer.dob'],
  [/\bco ?(buyer|purchaser|applicant|signer)\b.*\b(ssn|social security)\b/, 'co_buyer.ssn'],
  [/\bco ?(buyer|purchaser|applicant|signer)\b.*(\b(driver'?s?|dl|licen[cs]e)\b.*\b(state|st)\b|\bstate of (issue|licen[cs]e)\b|\bissuing state\b)/, 'co_buyer.dl_state'],
  [/\bco ?(buyer|purchaser|applicant|signer)\b.*\b(driver'?s?|dl|licen[cs]e)\b/, 'co_buyer.dl_number'],
  [DL_STATE, 'customer.dl_state'], [DL_NUMBER, 'customer.dl_number'],
  [/\b(d ?o ?b|date of birth|birth ?date)\b/, 'customer.dob'], [/\b(ssn|social security)\b/, 'customer.ssn'],
  [/\b(license|licence|credit|bank|routing|account)\b/, null],
  [/\bco ?(buyer|purchaser|applicant)\b.*\b(phone|cell|mobile)\b/, 'co_buyer.phone'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\be ?mail\b/, 'co_buyer.email'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\bcounty\b/, 'co_buyer.county'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\bcity\W+(state|st)\W.*\bzip\b/, 'co_buyer.city_state_zip'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\b(street|address)\b/, 'co_buyer.address_full'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\bcity\b/, 'co_buyer.city'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\bstate\b/, 'co_buyer.state'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\b(zip|postal)\b/, 'co_buyer.zip'],
  [/\bco ?(buyer|purchaser|applicant)\b.*\bname\b|^co ?(buyer|purchaser)$/, 'co_buyer.name'],
  [/\bco ?buyer\b|\bco ?purchaser\b|\bco ?applicant\b|\bco ?signer\b/, null],
  [/^deal( #| no| number)?$|\bdeal (#|no|number)\b/, 'deal.number'],
  [/^(sales )?manager( name)?$/, 'staff.sales_manager'],
  [/^county\b/, 'customer.county'],
  [/\bhome phone\b/, 'customer.home_phone'], [/\b(bus|business|work|office) phone\b/, 'customer.work_phone'],
  [/\b(price|fee|fees|tax|payment|amount|total|due|down|rebate|cost|deposit|registration|allowance)\b/, null],
  [/\bfirst name\b/, 'customer.first_name'], [/\b(last name|surname)\b/, 'customer.last_name'],
  [/\b(e ?mail)\b/, 'customer.email'],
  [/\b(phone|cell|mobile|telephone)\b/, 'customer.phone'],
  [/^street( address)?$/, 'customer.address_line'], [/\b(street|address)\b/, 'customer.address_full'], [/^city\W+(state|st)\W.*\bzip/, 'customer.city_state_zip'], [/^city\b/, 'customer.city'], [/^state\b/, 'customer.state'],
  [/\b(zip|postal)\b/, 'customer.zip'],
  [/\bmake ?model\b/, 'vehicle.make_model'], [/\bvin\b|\bserial\b/, 'vehicle.vin'], [/\bstock\b/, 'vehicle.stock_number'],
  [/^(vehicle )?year\b/, 'vehicle.year'], [/^(vehicle )?make\b/, 'vehicle.make'], [/^(vehicle )?model\b/, 'vehicle.model'],
  [/^(vehicle )?trim\b/, 'vehicle.trim'], [/\bavg\b|\baverage\b|\bbook\b/, null], [/\b(mileage|miles|odometer)\b/, 'vehicle.mileage'],
  [/\b(vehicle|year make model)\b/, 'vehicle.description'], [/^(vehicle |exterior )?colou?r\b/, 'vehicle.color'],
  [/\bsales ?(person|consultant|rep|associate)\b/, 'staff.salesperson'], [/\bsales manager\b/, 'staff.sales_manager'],
  [/\b(releasee|seller|lessor)\b|\b(dealer|dealership)( name)?$/, 'dealer.name'],
  [/^(date|today'?s date|date signed)$/, 'date.today'], [/^daily (call|log)\b|\blog for$/, 'date.today'],
  [/\b(name|buyer|customer|purchaser|consentee|client|applicant|print name|printed name)\b/, 'customer.full_name'],
];
const TRADE_KEYS = { 'vehicle.year': 'trade.year', 'vehicle.make': 'trade.make', 'vehicle.model': 'trade.model',
  'vehicle.trim': 'trade.trim', 'vehicle.vin': 'trade.vin', 'vehicle.mileage': 'trade.miles',
  'vehicle.description': 'trade.description', 'vehicle.color': 'trade.color', 'vehicle.make_model': 'trade.make_model', 'vehicle.stock_number': null };
const TRADE_ONLY = [[/\bpayoff\b/, 'trade.payoff'], [/\blien ?holder\b/, 'trade.lienholder'], [/\bacv\b/, 'trade.acv'],
  [/\b(trade|allowance) (offer|value|allowance)\b|\btrade allowance\b/, 'trade.offer'], [/\bcolou?r\b/, 'trade.color']];

export const clean = (s) => String(s || '').replace(/[_.]{2,}/g, ' ').replace(/[^a-zA-Z0-9#' ]+/g, ' ').replace(/\s+/g, ' ').trim();
const humanize = (name) => clean(String(name).replace(/\[\d+\]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' '));
export const fail = (message, status) => Object.assign(new Error(message), { status });

export function matchSource(label, { trade = false, party = 'customer' } = {}) {
  const l = clean(label).toLowerCase();
  if (!l) return null;
  if (party === 'dealer') {
    if (/\b(address|street)\b/.test(l)) return 'dealer.address';
    if (/\b(phone|telephone)\b/.test(l)) return 'dealer.phone';
    if (/\b(e ?mail)\b/.test(l)) return 'dealer.email';
  }
  if (trade) for (const [re, key] of TRADE_ONLY) if (re.test(l)) return key;
  if (trade && /\b(payoff|lien|acv)\b/.test(l)) return null;
  if (/\btrade\b/.test(l)) {
    for (const [re, key] of TRADE_ONLY) if (re.test(l)) return key;
    const base = RULES.find(([re]) => re.test(l.replace(/\btrade( in)?\b/, '').trim()));
    return base?.[1] ? TRADE_KEYS[base[1]] || null : null;
  }
  const hit = RULES.find(([re]) => re.test(l));
  if (!hit || !hit[1]) return null;
  if (trade && hit[1] in TRADE_KEYS) return TRADE_KEYS[hit[1]];
  return hit[1];
}


const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

async function drawnSegments(page, OPS, toView) {
  let ops;
  try { ops = await page.getOperatorList(); } catch { return { h: [], v: [], sq: [] }; }
  const h = []; const v = []; const sq = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let pending = [];
  const add = (a, b) => {
    const [x1, y1] = toView(...apply(ctm, ...a));
    const [x2, y2] = toView(...apply(ctm, ...b));
    if (Math.abs(y1 - y2) < 0.8 && Math.abs(x1 - x2) >= 1) h.push({ x0: Math.min(x1, x2), x1: Math.max(x1, x2), y: (y1 + y2) / 2 });
    else if (Math.abs(x1 - x2) < 0.8 && Math.abs(y1 - y2) >= 1) v.push({ x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
  };
  const commit = () => {
    for (const p of pending) {
      if (p.round) {
        const pts = p.round.map(([x, y]) => toView(...apply(ctm, x, y)));
        const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
        const w = Math.max(...xs) - Math.min(...xs); const hh = Math.max(...ys) - Math.min(...ys);
        if (w >= 4 && w <= 16 && Math.abs(w - hh) <= 2) sq.push({ x: Math.min(...xs), y: Math.min(...ys), w: (w + hh) / 2 });
        continue;
      }
      if (p.rect) {
        const pts = p.rect.map(([x, y]) => toView(...apply(ctm, x, y)));
        const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        const axis = pts.every((q, i) => { const r = pts[(i + 1) % 4]; return Math.abs(q[0] - r[0]) < 0.8 || Math.abs(q[1] - r[1]) < 0.8; });
        if (!axis) continue;
        if (x1 - x0 >= 4 && x1 - x0 <= 16 && Math.abs((x1 - x0) - (y1 - y0)) <= 2) sq.push({ x: x0, y: y0, w: ((x1 - x0) + (y1 - y0)) / 2 });
        if (y1 - y0 < 3 && x1 - x0 >= 1) h.push({ x0, x1, y: (y0 + y1) / 2 });
        else if (x1 - x0 < 3 && y1 - y0 >= 1) v.push({ x: (x0 + x1) / 2, y0, y1 });
        else { h.push({ x0, x1, y: y0 }, { x0, x1, y: y1 }); v.push({ x: x0, y0, y1 }, { x: x1, y0, y1 }); }
      } else add(p.a, p.b);
    }
    pending = [];
  };
  const paint = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke,
    OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (let i = 0; i < ops.fnArray.length; i += 1) {
    const fn = ops.fnArray[i]; const args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(args, ctm);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = mul(args[0], ctm); }
    else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.constructPath) {
      const [sub, coords, minMax] = args; let k = 0; let cur = null; let start = null;
      if (minMax && sub.some((op) => op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3)) {
        pending.push({ round: [[minMax[0], minMax[1]], [minMax[2], minMax[1]], [minMax[2], minMax[3]], [minMax[0], minMax[3]]] });
        continue;
      }
      for (const op of sub) {
        if (op === OPS.moveTo) { cur = [coords[k], coords[k + 1]]; start = cur; k += 2; }
        else if (op === OPS.lineTo) { const p = [coords[k], coords[k + 1]]; k += 2; if (cur) pending.push({ a: cur, b: p }); cur = p; }
        else if (op === OPS.curveTo) { cur = [coords[k + 4], coords[k + 5]]; k += 6; }
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) { cur = [coords[k + 2], coords[k + 3]]; k += 4; }
        else if (op === OPS.closePath) { if (cur && start) pending.push({ a: cur, b: start }); cur = start; }
        else if (op === OPS.rectangle) {
          const [x, y, w, hh] = coords.slice(k, k + 4); k += 4;
          pending.push({ rect: [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]] });
          cur = [x, y]; start = cur;
        }
      }
    } else if (paint.has(fn)) commit();
    else if (fn === OPS.endPath) pending = [];
  }
  h.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const merged = [];
  for (const s of h) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.y - s.y) <= 1.5 && s.x0 <= last.x1 + 1) last.x1 = Math.max(last.x1, s.x1);
    else merged.push({ ...s });
  }
  return { h: merged, v, sq };
}

const BOX_GLYPH = /^[\u2610\u25A1\u274F\u2751\u2752\u25FB\u25A2\u2B1C\u274D]$/;

export async function readPages(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const { OPS } = await getResolvedPDFJS();
  const out = [];
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const toView = (x, y) => { const [vx, vy] = vp.convertToViewportPoint(x, y); return [vx, vp.height - vy]; };
    const toUser = (x, y) => vp.convertToPdfPoint(x, vp.height - y);
    const items = [];
    const content = await page.getTextContent();
    for (const it of content.items) {
      if (typeof it.str !== 'string' || !it.str.length || !it.transform) continue;
      const t = it.transform;
      const [x, y] = toView(t[4], t[5]);
      const [ax, ay] = toView(t[4] + t[0], t[5] + t[1]);
      const dx = ax - x; const dy = ay - y;
      if (!(dx > 0) || Math.abs(dy) > 0.15 * Math.hypot(dx, dy)) continue;
      items.push({ str: it.str, x, y, w: it.width || 0, size: Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]) || 10, font: it.fontName, ux: t[4], uy: t[5] });
    }
    const { h, v, sq } = await drawnSegments(page, OPS, toView);
    for (const it of items) {
      const t = it.str.trim();
      const dingbat = t.length === 1 && (/dingbat|wingding|symbol/i.test(String(content.styles?.[it.font]?.fontFamily || ''))
        || ['\uF0A8', '\uF06F', '\uF071', '\uF0FE', '\uF0FD', '\uF072'].includes(t));
      if (BOX_GLYPH.test(t) || dingbat) { sq.push({ x: it.x, y: it.y - it.size * 0.1, w: Math.max(5, it.size * 0.8), glyph: true }); continue; }
      const per = it.str.length ? it.w / it.str.length : 0;
      const marks = [...it.str.matchAll(/\[\s{0,3}\]|\(\s?\)/g)];
      marks.forEach((m, k) => {
        const end = marks[k + 1]?.index ?? it.str.length;
        const text = clean(it.str.slice(m.index + m[0].length, end));
        const w = Math.max(5, Math.min(it.size * 0.9, per * m[0].length));
        sq.push({ x: it.x + per * m.index + (per * m[0].length - w) / 2, y: it.y - it.size * 0.1, w, glyph: true, ...(text ? { text } : {}) });
      });
    }
    const unique = [];
    for (const b of sq) if (!unique.some((o) => Math.abs(o.x - b.x) < 2 && Math.abs(o.y - b.y) < 2)) unique.push(b);
    const touching = (b) => unique.filter((o) => o !== b && Math.abs(o.y - b.y) < 1.5 && Math.abs(o.w - b.w) < 1.5 && Math.abs(Math.abs(o.x - b.x) - b.w) < 2.5);
    const boxes = unique.filter((b) => {
      const seen = new Set([b]); const queue = [b];
      while (queue.length && seen.size < 5) for (const o of touching(queue.shift())) if (!seen.has(o)) { seen.add(o); queue.push(o); }
      return seen.size < 5;
    });
    out.push({ page: n, width: vp.width, height: vp.height, rotate: ((page.rotate % 360) + 360) % 360, toUser, toView, items, h, v, sq: boxes });
  }
  return out;
}

function textLines(pages) {
  const lines = [];
  for (const p of pages) {
    const mine = [];
    for (const item of p.items) {
      const line = mine.find((l) => Math.abs(l.y - item.y) <= 2.5);
      if (line) line.items.push(item); else mine.push({ page: p.page, y: item.y, items: [item] });
    }
    for (const l of mine) l.items.sort((a, b) => a.x - b.x);
    lines.push(...mine.sort((a, b) => b.y - a.y));
  }
  return lines;
}

const isHeading = (text) => text.length <= 60 && !/_{3,}/.test(text) && /[A-Z]{3}/.test(text) && text === text.toUpperCase();

const labelOf = (words) => {
  const t = clean(String(words).replace(/[:–-]\s*$/, '')).replace(/\s+/g, ' ').trim();
  const after = t.includes(':') ? t.slice(t.lastIndexOf(':') + 1).trim() : t;
  return (after || t).split(' ').slice(-6).join(' ');
};

function blankAt(p, { x, y, w, size }) {
  const [ux, uy] = p.toUser(x, y);
  return { page: p.page, x: ux, y: uy, w, h: size, size, rot: p.rotate };
}

function drawnBlanks(p, taken) {
  const found = [];
  const vSegs = p.v;
  const sizes = p.items.filter((it) => clean(it.str)).map((it) => it.size).sort((x, y) => x - y);
  const typical = sizes[Math.floor(sizes.length / 2)] || 10;
  const pieces = [];
  for (const s of p.h) {
    const cuts = vSegs.filter((v) => v.x > s.x0 + 3 && v.x < s.x1 - 3 && v.y0 <= s.y + 2 && v.y1 >= s.y - 2)
      .map((v) => v.x).sort((a, b) => a - b);
    const edges = [...new Set([s.x0, ...cuts.map((c) => Math.round(c * 10) / 10), s.x1])];
    const cells = edges.slice(1).map((e, i) => e - edges[i]);
    if (cells.length >= 5 && cells.every((c) => c >= 6 && c < 30 && Math.abs(c - cells[0]) < 2)) {
      pieces.push({ x0: s.x0, x1: s.x1, y: s.y, comb: cells.length });
      continue;
    }
    let x0 = s.x0;
    for (const c of [...cuts, s.x1]) { if (c - x0 >= 30) pieces.push({ x0, x1: c, y: s.y }); x0 = c; }
  }
  const near = (y0, y1, x0, x1) => p.items.filter((it) => it.y >= y0 && it.y <= y1 && it.x + it.w > x0 && it.x < x1 && clean(it.str));
  for (const s of pieces) {
    const width = s.x1 - s.x0;
    if (width > p.width * 0.9) continue;
    if (taken(p.page, s)) continue;
    if (pieces.some((o) => o !== s && o.y < s.y && s.y - o.y <= 26 && Math.abs(o.x0 - s.x0) <= 3 && Math.abs(o.x1 - s.x1) <= 3)) continue;
    const ceiling = pieces.filter((o) => o !== s && o.y > s.y + 6 && o.y - s.y <= 45
      && Math.min(o.x1, s.x1) - Math.max(o.x0, s.x0) >= 0.5 * width).sort((a, b) => a.y - b.y)[0];
    const top = ceiling ? ceiling.y - 1 : s.y + 9;
    const inside = near(s.y - 1, top, s.x0 + 1, s.x1 - 1).filter((it) => it.x + it.w / 2 >= s.x0 && it.x + it.w / 2 <= s.x1);
    const onLine = inside.filter((it) => it.y <= s.y + 9);
    let x0 = s.x0 + 2; let label = ''; let size = 10;
    if (onLine.length) {
      const end = Math.max(...onLine.map((it) => it.x + it.w));
      if (onLine.some((it) => it.x > s.x0 + 0.5 * width) || s.x1 - end < 40) continue;
      const words = onLine.sort((a, b) => a.x - b.x).map((it) => it.str).join(' ').trim();
      if (isHeading(words) && !/:\s*$/.test(words)) continue;
      x0 = end + 4; label = labelOf(words);
    } else if (ceiling && inside.length) {
      const caption = inside.sort((a, b) => b.y - a.y || a.x - b.x).map((it) => it.str).join(' ').trim();
      const room = Math.min(...inside.map((it) => it.y)) - s.y;
      if (caption.length > 40 || room < 8) continue;
      label = labelOf(caption); size = Math.min(10, room - 2);
    } else if (inside.length) continue;
    if (!label) {
      const prev = pieces.filter((o) => Math.abs(o.y - s.y) <= 1.5 && o.x1 <= s.x0 + 1).reduce((m, o) => Math.max(m, o.x1), s.x0 - 160);
      const left = p.items.filter((it) => it.y >= s.y - 2 && it.y <= s.y + 10 && it.x >= prev - 1 && it.x + it.w <= s.x0 + 3 && clean(it.str))
        .sort((a, b) => a.x - b.x);
      const words = left.map((it) => it.str).join(' ').trim();
      if (left.length && isHeading(words) && !/:\s*$/.test(words)
        && (width > p.width * 0.6 || left.some((it) => it.size > typical + 1))) continue;
      if (left.length) label = labelOf(words);
    }
    const floor = pieces.some((o) => o !== s && o.y < s.y - 6 && s.y - o.y <= 45
      && Math.min(o.x1, s.x1) - Math.max(o.x0, s.x0) >= 0.5 * width);
    if (!label && !ceiling && !floor && width < p.width * 0.7) {
      const under = p.items.filter((it) => it.y < s.y - 1 && it.y >= s.y - 14 && it.x >= s.x0 - 5 && it.x <= s.x0 + 0.6 * width && clean(it.str))
        .sort((a, b) => a.x - b.x);
      const lineY = under.length ? Math.max(...under.map((it) => it.y)) : null;
      if (under.length) label = labelOf(under.filter((it) => Math.abs(it.y - lineY) <= 2.5 && it.x + it.w <= s.x1 + 5).map((it) => it.str).join(' '));
    }
    if (!label) continue;
    found.push({ x: x0, y: s.y + 2, w: s.x1 - x0 - 2, size: Math.max(6, size), label, line: s, ...(s.comb ? { comb: s.comb } : {}) });
  }
  return found;
}

export async function detectFields(buffer) {
  if (!buffer?.length) throw fail('The file is empty', 400);
  if (buffer.length > MAX_BYTES) throw fail('The file is larger than 15 MB', 400);
  if (buffer.subarray(0, 1024).indexOf('%PDF-') < 0) throw fail('That file is not a PDF', 400);
  let doc;
  try { doc = await PDFDocument.load(buffer, { updateMetadata: false }); } catch (e) {
    if (!/encrypt/i.test(e?.message || '')) throw fail('The PDF could not be read (it may be damaged)', 400);
    const opens = await getDocumentProxy(new Uint8Array(buffer)).then(() => true, () => false);
    throw fail(opens ? 'This PDF is locked against changes, so it can\'t be filled in. Open it, choose Print > Save as PDF '
      + '(or remove its security in Acrobat), and upload that copy.' : 'The PDF is password-protected: upload an unlocked copy', 400);
  }
  if (String(doc.getKeywords() || '').includes('autopulse-filled-copy')) {
    throw fail('This PDF is a copy already filled in for a customer (downloaded with Export to form). Upload the blank '
      + 'original form instead.', 422);
  }
  const hadAcroForm = Boolean(doc.catalog.lookup(PDFName.of('AcroForm')));
  const form = doc.getForm();
  const acro = form.getFields();
  if (!acro.length && hadAcroForm) {
    throw fail('This PDF\'s fill-in boxes were removed: it is a copy already filled in (or flattened). Upload the blank '
      + 'original form instead.', 422);
  }
  const pages = await readPages(buffer);
  const lines = textLines(pages);
  const textChars = lines.reduce((t, l) => t + l.items.reduce((s, i) => s + i.str.trim().length, 0), 0);
  if (form.hasXFA() && !acro.length) {
    throw fail('This is a LiveCycle (XFA) form, which can\'t be filled outside Adobe Reader. Open it in Adobe Reader, '
      + 'choose Print > Save as PDF, and upload that copy.', 422);
  }
  const title = lines.filter((l) => l.page === 1).map((l) => l.items.map((i) => i.str).join(' ').trim()).find(isHeading) || '';
  const tradeDoc = /trade/i.test(title);
  const fields = [];
  let n = 0;
  const docPages = doc.getPages();
  const headingAbove = (page, y) => lines.filter((l) => l.page < page || (l.page === page && l.y > y)).reverse()
    .map((l) => l.items.map((i) => i.str).join(' ').trim()).find(isHeading) || '';

  for (const f of acro) {
    const check = f instanceof PDFCheckBox;
    const radio = f instanceof PDFRadioGroup;
    if (!(f instanceof PDFTextField) && !check && !radio) continue;
    const widgets = f.acroField.getWidgets();
    const exportValues = radio ? (() => { try { return f.getOptions(); } catch { return []; } })() : [];
    for (const [wi, widget] of (radio ? widgets : widgets.slice(0, 1)).entries()) {
      const onValue = (() => { try { return widget.getOnValue()?.decodeText?.() || null; } catch { return null; } })();
      const pdfOption = radio ? (exportValues.length === widgets.length ? exportValues[wi] : onValue) : null;
      const r = widget.getRectangle();
      const page = Math.max(1, docPages.findIndex((pg) => pg.ref === widget.P()) + 1);
      const p = pages[page - 1];
      if (!p) continue;
      const box = viewBox(p, r);
      const row = p.items.filter((it) => it.y >= box.y - 3 && it.y <= box.y + box.h + 2 && it.x + it.w <= box.x + 4
        && box.x - (it.x + it.w) < 160 && clean(it.str)).sort((a, b) => b.x - a.x)[0];
      const inline = !row && p.items.filter((it) => it.y >= box.y - 3 && it.y <= box.y + box.h + 2 && it.x < box.x - 4
        && box.x - it.x < 220 && clean(it.str.split(/_{3,}/)[0])).sort((a, b) => a.x - b.x)
        .map((it) => it.str.split(/_{3,}/)[0]).join(' ');
      const above = !row && !clean(inline) && p.items.filter((it) => it.y > box.y + box.h - 2 && it.y - (box.y + box.h) < 16
        && Math.abs(it.x - box.x) < 60 && clean(it.str))
        .sort((a, b) => (a.y - b.y) + (Math.abs(a.x - box.x) - Math.abs(b.x - box.x)))[0];
      let near = clean(row?.str || inline || above?.str);
      const yesNo = (check || radio) && /^(yes|no|y|n)$/i.test(near) ? near : null;
      if (yesNo) {
        const words = (it) => clean(it.str) && !/^(yes|no|y|n)$/i.test(clean(it.str));
        const mid = box.y + box.h / 2;
        const q = p.items.filter((it) => words(it) && it.x < box.x - 20 && box.x - it.x < 450 && Math.abs(it.y - mid) < 16)
          .sort((a, b) => b.x - a.x)[0];
        if (q) {
          const top = p.items.find((it) => words(it) && it !== q && Math.abs(it.x - q.x) < 25 && it.y > q.y && it.y - q.y < 14);
          near = `${clean([top?.str, q.str].filter(Boolean).join(' '))}: ${near}`;
        }
      }
      const tip = tooltip(f);
      const trade = tradeDoc || /trade/i.test(headingAbove(page, box.y));
      const choiceWord = (check || radio) ? (yesNo || clean(row?.str || inline || above?.str) || (onValue && !/^(on|yes|off|\d+)$/i.test(onValue) ? onValue : '')) : '';
      fields.push({ id: `f${(n += 1)}`, kind: 'pdf_field', pdf_field: f.getName(), label: tip || near || humanize(f.getName()),
        page, x: r.x, y: r.y, w: r.width, h: r.height, size: Math.min(11, Math.max(7, r.height * 0.6)), rot: p.rotate,
        vx: box.x, vy: box.y, vw: box.w,
        ...(check || radio ? { option: clean(choiceWord).slice(0, 40) || null } : {}), ...(radio ? { pdf_option: pdfOption } : {}),
        _trade: trade, _how: radio ? 'radio' : check ? 'checkbox' : tip ? 'tooltip' : 'field',
        source: check || radio ? null : (tip && matchSource(tip, { trade })) || matchSource(near, { trade }) || matchSource(humanize(f.getName()), { trade }) });
    }
  }
  const taken = (page, s) => fields.some((f) => f.page === page && Math.abs((f.vy ?? f.y) - s.y) < 10
    && Math.min((f.vx ?? f.x) + (f.vw ?? f.w), s.x1) - Math.max(f.vx ?? f.x, s.x0) > 0.4 * Math.min(f.vw ?? f.w, s.x1 - s.x0));

  let heading = '';
  let party = 'customer';
  let carry = '';
  for (const line of lines) {
    const p = pages[line.page - 1];
    const text = line.items.map((i) => i.str).join(' ').trim();
    if (isHeading(text)) { heading = text; carry = ''; continue; }
    let before = '';
    for (const it of line.items) {
      const perChar = it.str.length ? it.w / it.str.length : 0;
      let last = 0;
      for (const m of it.str.matchAll(BLANK_RUN)) {
        before += ` ${it.str.slice(last, m.index)}`;
        last = m.index + m[0].length;
        if (/\b(releasee|seller|dealer|dealership|lessor)\b/i.test(before)) party = 'dealer';
        else if (/\b(consentee|buyer|customer|purchaser|applicant|lessee|co-?buyer)\b/i.test(before)) party = 'customer';
        const x = it.x + perChar * m.index;
        const w = perChar * m[0].length;
        const label = labelOf(clean(before) ? before : carry);
        before = '';
        if (w < 15 || taken(line.page, { x0: x, x1: x + w, y: line.y })) continue;
        const size = Math.min(10, Math.max(7, it.size * 0.9));
        fields.push({ id: `f${(n += 1)}`, kind: 'blank', label, ...blankAt(p, { x: x + 1, y: line.y + 1, w, size }),
          h: it.size, vx: x, vy: line.y, vw: w,
          _trade: tradeDoc || /trade/i.test(heading), _party: party, _how: 'underscore',
          source: matchSource(label, { trade: tradeDoc || /trade/i.test(heading), party }) });
      }
      before += ` ${it.str.slice(last)}`;
    }
    carry = before.trim() ? before : '';
  }

  for (const p of pages) {
    for (const b of drawnBlanks(p, taken)) {
      const trade = tradeDoc || /trade/i.test(headingAbove(p.page, b.y));
      const before = p.items.filter((it) => it.y > b.y + 12 && it.y < b.y + 80).map((it) => it.str).join(' ');
      const party = /\b(releasee|seller|dealer|dealership|lessor)\b/i.test(before.slice(-120))
        && !/\b(consentee|buyer|customer|purchaser)\b/i.test(b.label) ? 'dealer' : 'customer';
      fields.push({ id: `f${(n += 1)}`, kind: 'blank', label: b.label, ...blankAt(p, b), ...(b.comb ? { comb: b.comb } : {}), vx: b.x, vy: b.y, vw: b.w,
        _trade: trade, _party: /\b(dealer|seller|releasee)\b/i.test(b.label) ? 'dealer' : party, _how: 'line',
        source: matchSource(b.label, { trade, party: /\b(dealer|seller|releasee)\b/i.test(b.label) ? 'dealer' : party }) });
    }
  }

  for (const p of pages) {
    const words = p.items.filter((it) => clean(it.str));
    for (const b of p.sq) {
      const inField = fields.some((f) => f.kind === 'pdf_field' && f.page === p.page && f.vx != null
        && b.x + b.w / 2 >= f.vx - 2 && b.x + b.w / 2 <= f.vx + f.vw + 2 && Math.abs(b.y + b.w / 2 - (f.vy + (f.h || 0) / 2)) <= Math.max(6, (f.h || 0)));
      if (inField || fields.some((f) => f._how === 'checkbox' && f.kind === 'blank' && f.page === p.page && Math.abs(f.vx - b.x) < 3 && Math.abs(f.vy - b.y) < 3)) continue;
      const mid = b.y + b.w / 2;
      const right = words.filter((it) => it.x >= b.x + b.w - 1 && it.x - (b.x + b.w) < 14 && Math.abs(it.y + it.size * 0.35 - mid) < 6).sort((a, z) => a.x - z.x);
      const row = [];
      for (const it of right.length ? words.filter((w) => Math.abs(w.y - right[0].y) < 2 && w.x >= right[0].x).sort((a, z) => a.x - z.x) : []) {
        const prev = row[row.length - 1];
        if (prev && it.x - (prev.x + prev.w) > 12) break;
        if (p.sq.some((o) => o !== b && o.x > b.x && o.x < it.x && Math.abs(o.y - b.y) < 3)) break;
        row.push(it);
      }
      const left = !row.length ? words.filter((it) => it.x + it.w <= b.x + 1 && b.x - (it.x + it.w) < 30 && Math.abs(it.y + it.size * 0.35 - mid) < 6).sort((a, z) => z.x - a.x)[0] : null;
      const label = b.text ? labelOf(b.text) : labelOf(row.length ? row.map((it) => it.str).join(' ') : left?.str || '');
      const [ux, uy] = p.toUser(b.x, b.y);
      const trade = tradeDoc || /trade/i.test(headingAbove(p.page, b.y));
      fields.push({ id: `f${(n += 1)}`, kind: 'blank', label: label || 'Tick box', option: label || null, page: p.page, x: ux, y: uy,
        w: b.w, h: b.w, size: b.w, rot: p.rotate, vx: b.x, vy: b.y, vw: b.w, _trade: trade, _how: 'checkbox', source: null });
    }
  }

  for (const f of fields) { Object.assign(f, describe(f)); for (const k of ['vx', 'vy', 'vw', '_trade', '_party', '_how']) delete f[k]; }
  fields.sort((a, b) => a.page - b.page);
  const scan = !fields.length && textChars < 20;
  const words = lines.flatMap((l) => l.items.map((i) => i.str)).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const fingerprint = { sha256: createHash('sha256').update(buffer).digest('hex'),
    text_hash: words.length >= 40 ? createHash('sha256').update(words).digest('hex') : null,
    page_sizes: pages.map((p) => `${Math.round(p.width)}x${Math.round(p.height)}`).join(','),
    field_names: acro.length ? createHash('sha256').update(acro.map((f) => f.getName()).sort().join('|')).digest('hex') : null };
  return { fillable: acro.length > 0, pages: pages.length, scan, fields, fingerprint, guess: guessName(pages) };
}

const NEVER = /\b(sign|signature|initial|initials|licen[cs]e|bank|routing|account|credit|price|fee|fees|tax|payment|amount|total|due|down|rebate|cost|deposit)\b/;
const HOW_SURE = { tooltip: 0.95, field: 0.9, underscore: 0.85, line: 0.75, checkbox: 0.9, radio: 0.9 };
export function describe(f) {
  const l = clean(f.label).toLowerCase();
  const fieldType = f.field_type || (f._how === 'checkbox' ? 'checkbox' : f._how === 'radio' ? 'radio' : /\binitials?\b/.test(l) ? 'initials'
    : /\b(sign|signature)\b/.test(l) ? 'signature' : /\bdate\b/.test(l) || f.source?.startsWith('date.') ? 'date' : 'text');
  const choice = ['checkbox', 'radio'].includes(fieldType);
  const vehicleWord = /\b(year|make|model|trim|vin|stock|mileage|miles|odometer|colou?r|vehicle)\b/.test(l);
  const context = /\bco ?(buyer|applicant|signer)\b/.test(l) ? 'co_buyer'
    : f.source?.startsWith('customer.') ? 'buyer'
      : f.source?.startsWith('trade.') || (f._trade && vehicleWord) ? 'trade_in'
        : f.source?.startsWith('vehicle.') || vehicleWord ? 'vehicle_being_bought'
          : f.source?.startsWith('dealer.') || f.source?.startsWith('staff.') || f._party === 'dealer' ? 'dealer'
            : f._trade ? 'trade_in' : 'buyer';
  const tradeMoney = /\b(payoff|acv|lien ?holder|trade (offer|value))\b/.test(l);
  const datedSigning = fieldType === 'date' && f.source?.startsWith('date.') && !/\b(birth|dob)\b/.test(l);
  const license = /\.dl_(number|state)$/.test(f.source || '');
  const never = (NEVER.test(l) && !tradeMoney && !datedSigning && !license) || ['signature', 'initials'].includes(fieldType)
    || (choice && !(CHECKABLE[f.source] && f.option))
    || (context === 'co_buyer' && !f.source?.startsWith('co_buyer.'));
  const source = never ? null : f.source;
  const sure = f.confidence ?? HOW_SURE[f._how] ?? 0.7;
  return { source, field_type: fieldType, context, fill_policy: source ? 'automatic' : 'person',
    confidence: Math.round((f.found_by === 'ai' || source || never ? sure : sure * 0.6) * 100) / 100,
    bbox: [f.x, f.y, f.x + (f.w || 0), f.y + (f.h || f.size || 0)].map((v) => Math.round(v * 10) / 10) };
}

function tooltip(field) {
  try {
    const tu = field.acroField.dict.lookup(PDFName.of('TU'));
    return clean(tu?.decodeText?.() || '').slice(0, 80);
  } catch { return ''; }
}

function viewBox(p, r) {
  const pts = [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]].map(([x, y]) => p.toView(x, y));
  const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export async function redetectEmpty(templates, { readFile, Model }) {
  let fixed = 0;
  for (const t of templates) {
    const v = (t.versions || []).find((x) => x.version === t.current_version);
    if (!v?.source_file_id || !Array.isArray(v.fields) || v.fields.length || v.redetected || v.found_by_ai) continue;
    try {
      const found = await detectFields(await readFile(v.source_file_id));
      await Model.updateOne({ _id: t._id, 'versions.version': v.version }, { $set: { 'versions.$.fields': found.fields,
        'versions.$.fillable': found.fillable, 'versions.$.redetected': true } });
      v.fields = found.fields; v.fillable = found.fillable;
      fixed += 1;
    } catch { }
  }
  return fixed;
}
