import { teamCaller } from '../_shared';
import { endCurrent } from '@lib/timeOff';

export const runtime = 'nodejs';

export async function POST(req) {
  const t = await teamCaller(req, { manage: false });
  if (t.response) return t.response;
  if (t.user.$locals?.impersonated) return Response.json({ ok: false, message: 'Login as never changes their status' }, { status: 403 });
  const changed = await endCurrent(t.user._id, 'popup', t.user.name || null);
  return Response.json({ ok: true, changed });
}
