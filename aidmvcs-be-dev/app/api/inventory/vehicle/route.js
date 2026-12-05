import dbConnect from '@lib/mongodb';
import Vehicle from '@models/Vehicle';
import { requireDealerAccess } from '@lib/apiGuard';

export const runtime = 'nodejs';
const HIDDEN = '-cost -totalcost -totalCost -invoice -wholesale -__v';

export async function GET(req) {
  await dbConnect();
  const params = new URL(req.url).searchParams;
  const dealerId = params.get('dealer_id') || '';
  const access = await requireDealerAccess(req, dealerId);
  if (access.response) return access.response;
  const vin = String(params.get('vin') || '').trim().toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{5,17}$/.test(vin)) return Response.json({ error: 'A VIN is required' }, { status: 400 });
  const car = await Vehicle.findOne({ dealerId: String(dealerId), vin: { $in: [vin, vin.toLowerCase()] } })
    .sort({ removedAt: 1 }).select(HIDDEN).lean();
  if (!car) return Response.json({ error: 'That car is not in this dealership\'s inventory' }, { status: 404 });
  return Response.json({ vehicle: { ...car, in_stock: !car.removedAt } }, { headers: { 'Cache-Control': 'no-store' } });
}
