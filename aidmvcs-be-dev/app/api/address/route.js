import { requireUser } from '@lib/apiGuard';
import { lookupZip, suggestAddresses } from '@lib/address/photon';

export const runtime = 'nodejs';

const WINDOW_MS = 60 * 1000;
const PER_WINDOW = 120;
const hits = new Map();

function tooMany(userId) {
  const now = Date.now();
  const entry = hits.get(userId);
  if (!entry || now - entry.at > WINDOW_MS) { hits.set(userId, { at: now, n: 1 }); return false; }
  entry.n += 1;
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > WINDOW_MS) hits.delete(k);
  return entry.n > PER_WINDOW;
}

export async function GET(req) {
  const auth = await requireUser(req);
  if (auth.response) return auth.response;
  const headers = { 'Cache-Control': 'no-store' };
  if (tooMany(String(auth.user._id))) return Response.json({ suggestions: [], zip: null }, { status: 429, headers });
  const params = new URL(req.url).searchParams;
  try {
    if (params.has('zip')) return Response.json({ zip: await lookupZip(params.get('zip')) }, { headers });
    return Response.json({ suggestions: await suggestAddresses(params.get('q')) }, { headers });
  } catch (e) {
    console.error('[address]', e.message);
    return Response.json({ suggestions: [], zip: null }, { headers });
  }
}
