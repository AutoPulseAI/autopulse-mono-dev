import mongoose from "mongoose";
import Notification from "@models/Notification";
import { requireDealerSession } from "../dealer-ai/_lib/dealerAi";

export const dynamic = "force-dynamic";

export async function GET(req) {
  const url = new URL(req.url);
  const session = await requireDealerSession(req, url.searchParams.get("dealer_id"));
  if (session.error) return session.error;
  const q = { user_id: session.user._id, dealer_id: String(session.dealerId), cleared_at: { $ne: null } };
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from || to) q.at = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) };
  const kinds = url.searchParams.getAll("kind").filter(Boolean);
  if (kinds.length) q.kind = { $in: kinds };
  const before = url.searchParams.get("before");
  if (before && mongoose.isValidObjectId(before)) q._id = { $lt: before };
  const rows = await Notification.find(q).sort({ at: -1, _id: -1 }).limit(100).lean();
  return Response.json({ items: rows.map((n) => ({ key: `n:${n._id}`, id: String(n._id), kind: n.kind, lead_id: n.lead_id ? String(n.lead_id) : null,
    name: n.name, text: n.text, by: n.by_name, whose: n.whose, at: n.at, cleared_at: n.cleared_at, href: n.href || null })) });
}
