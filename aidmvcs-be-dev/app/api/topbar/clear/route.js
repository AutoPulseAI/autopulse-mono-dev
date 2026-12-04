import mongoose from "mongoose";
import NotificationClear from "@models/NotificationClear";
import Notification from "@models/Notification";
import { jsonError, requireDealerSession } from "../../dealer-ai/_lib/dealerAi";

export const dynamic = "force-dynamic";
const KEY = /^(alert|call|new|moved|taken|esc|due|n):[A-Za-z0-9_-]{1,64}$/;
const MAX = 1000;

export async function POST(req) {
  const url = new URL(req.url);
  const session = await requireDealerSession(req, url.searchParams.get("dealer_id"));
  if (session.error) return session.error;
  let body;
  try { body = await req.json(); } catch { return jsonError("The request body must be JSON", 400); }
  const keys = [...new Set((Array.isArray(body?.keys) ? body.keys : []).map(String))];
  if (keys.length > MAX) return jsonError(`At most ${MAX} notifications at a time`, 400);
  if (keys.some((k) => !KEY.test(k))) return jsonError("Unknown notification", 400);
  if (!keys.length && body?.all !== true) return jsonError("Nothing to clear", 400);
  const who = { user_id: session.user._id, dealer_id: session.dealerId };
  const at = new Date();
  const stored = keys.filter((k) => k.startsWith("n:")).map((k) => k.slice(2)).filter((id) => mongoose.isValidObjectId(id));
  const live = keys.filter((k) => !k.startsWith("n:"));
  if (stored.length || body?.all === true) {
    await Notification.updateMany({ user_id: session.user._id, dealer_id: String(session.dealerId), cleared_at: null,
      ...(body?.all === true ? {} : { _id: { $in: stored } }) }, { $set: { cleared_at: at, read_at: at } });
  }
  const snaps = (Array.isArray(body?.items) ? body.items : []).filter((i) => i && KEY.test(String(i.key)) && !String(i.key).startsWith("n:")
    && (live.includes(String(i.key)) || body?.all === true)).slice(0, MAX);
  if (snaps.length) {
    await Notification.insertMany(snaps.map((i) => ({ dealer_id: String(session.dealerId), user_id: session.user._id, key: String(i.key),
      kind: String(i.kind || String(i.key).split(":")[0]).slice(0, 40), lead_id: mongoose.isValidObjectId(i.lead_id) ? i.lead_id : null,
      name: i.name ? String(i.name).slice(0, 120) : null, text: i.text ? String(i.text).slice(0, 500) : null,
      whose: i.whose ? String(i.whose).slice(0, 80) : null, at: i.at && !Number.isNaN(new Date(i.at).getTime()) ? new Date(i.at) : at, read_at: at, cleared_at: at })), { ordered: false }).catch(() => null);
  }
  const ops = live.map((key) => ({ updateOne: { filter: { ...who, key }, update: { $set: { at } }, upsert: true } }));
  if (body?.all === true) ops.push({ updateOne: { filter: { ...who, key: "all" }, update: { $set: { at } }, upsert: true } });
  if (ops.length) await NotificationClear.bulkWrite(ops, { ordered: false });
  return Response.json({ ok: true, cleared: keys.length });
}
