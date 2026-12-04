import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import { requireDealerAccess } from '@lib/apiGuard';
import { contactMatches } from '@lib/leadDuplicates';

export const runtime = 'nodejs';

export async function GET(req) {
  await dbConnect();
  const p = new URL(req.url).searchParams;
  const dealerId = String(p.get('dealer_id') || '');
  if (!mongoose.isValidObjectId(dealerId)) return Response.json({ error: 'dealer_id is not valid' }, { status: 400 });
  const guard = await requireDealerAccess(req, dealerId);
  if (guard.response) return guard.response;
  return Response.json(await contactMatches(dealerId, { phone: p.get('phone') || '', email: p.get('email') || '' }));
}
