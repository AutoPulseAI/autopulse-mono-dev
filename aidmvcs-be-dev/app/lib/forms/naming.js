const KNOWN = [
  ['trade appraisal', 'Trade Appraisal', 'Trade appraisal'], ['trade-in appraisal', 'Trade-In Appraisal', 'Trade appraisal'],
  ['appraisal worksheet', 'Appraisal Worksheet', 'Trade appraisal'], ['vehicle appraisal', 'Vehicle Appraisal', 'Trade appraisal'],
  ["buyer's order", "Buyer's Order", "Buyer's order"], ['buyers order', "Buyer's Order", "Buyer's order"],
  ['purchase agreement', 'Purchase Agreement', "Buyer's order"], ['retail purchase', 'Retail Purchase Agreement', "Buyer's order"],
  ['credit application', 'Credit Application', 'Credit app'], ['credit app', 'Credit Application', 'Credit app'],
  ['we owe', 'We Owe', 'We Owe'], ['due bill', 'Due Bill', 'We Owe'],
  ['delivery checklist', 'Delivery Checklist', 'Delivery checklist'], ['delivery check list', 'Delivery Checklist', 'Delivery checklist'],
  ['test drive', 'Test Drive Agreement', 'Test drive'], ['demo agreement', 'Demo Agreement', 'Test drive'],
  ['daily call log', 'Daily Call Log', 'Other'], ['call log', 'Call Log', 'Other'],
  ['guest sheet', 'Guest Sheet', 'Customer info'], ['up sheet', 'Up Sheet', 'Customer info'],
  ['customer information', 'Customer Information', 'Customer info'], ['customer info', 'Customer Information', 'Customer info'],
  ['referral', 'Referral', 'Customer info'],
  ['media release', 'Media Release', 'Privacy / consent'], ['privacy notice', 'Privacy Notice', 'Privacy / consent'],
  ['privacy policy', 'Privacy Notice', 'Privacy / consent'], ['consent', 'Consent', 'Privacy / consent'],
  ['odometer', 'Odometer Statement', 'Other'], ['power of attorney', 'Power of Attorney', 'Other'],
];

const titleCase = (s) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/'S\b/g, "'s");
const tidy = (s) => String(s || '').replace(/_{2,}/g, ' ').replace(/[:|]+/g, ' ').replace(/\s+/g, ' ').trim();

export function guessName(pages) {
  const p = pages?.[0];
  if (!p) return { name: null, category: null };
  const top = p.items.filter((it) => tidy(it.str) && it.y > p.height * 0.55);
  const text = top.sort((a, b) => b.y - a.y || a.x - b.x).map((it) => tidy(it.str)).join(' ').toLowerCase();
  for (const [needle, name, category] of KNOWN) if (text.includes(needle)) return { name, category };
  const biggest = Math.max(0, ...top.map((it) => it.size));
  const line = top.filter((it) => it.size >= biggest - 0.5).sort((a, b) => b.y - a.y || a.x - b.x);
  const first = line[0];
  const words = first ? tidy(line.filter((it) => Math.abs(it.y - first.y) < 2).map((it) => it.str).join(' ')) : '';
  if (words.length < 3 || words.length > 60) return { name: null, category: null };
  return { name: titleCase(words), category: null };
}

export async function uniqueName(Model, dealerId, wanted, exceptId = null) {
  const base = String(wanted || 'Form').trim().slice(0, 110) || 'Form';
  const taken = new Set((await Model.find({ dealer_id: dealerId, deleted_at: null, ...(exceptId ? { _id: { $ne: exceptId } } : {}) })
    .select('name').lean()).map((t) => t.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; n < 500; n += 1) if (!taken.has(`${base} (${n})`.toLowerCase())) return `${base} (${n})`;
  return `${base} (${Date.now()})`;
}
