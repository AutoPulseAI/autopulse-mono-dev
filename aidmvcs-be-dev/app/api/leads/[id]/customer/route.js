import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Lead from '@models/Lead';
import { requireDealerAccess } from '@lib/apiGuard';
import { linkCustomerToLead } from '@lib/customerResolver';

export const runtime = 'nodejs';

export async function POST(req, { params }) {
  await dbConnect();
  const { id } = await params;
  const lead = mongoose.isValidObjectId(id) ? await Lead.findById(id) : null;
  if (!lead) return Response.json({ error: 'Lead not found' }, { status: 404 });
  const access = await requireDealerAccess(req, lead.dealer_id);
  if (access.response) return Response.json({ error: 'Lead not found' }, { status: 404 });
  if (!lead.customer_id) await linkCustomerToLead(lead, { source: 'staff' });
  if (!lead.customer_id) return Response.json({ error: 'Could not create the customer profile' }, { status: 500 });
  return Response.json({ ok: true, customer_id: String(lead.customer_id) });
}
