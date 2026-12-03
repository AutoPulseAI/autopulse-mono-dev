import { NextResponse } from "next/server";
import Lead from "@models/Lead";
import User from "@models/User";
import { releaseAiHold, suppressAiToday } from "@lib/ai/aiHoldRelease";
import { requireLeadAccess } from "../../../_lib/dealerAi";

const actor = async (user) => (user?._id ? User.findById(user._id).select("name email").lean() : null);

export async function POST(req, { params }) {
  const access = await requireLeadAccess(req, params);
  if (access.error) return access.error;
  const lead = await Lead.findById(access.leadId).select("dealer_id customer_id ai_hold_until ai_hold_kind").lean();
  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  const out = await suppressAiToday({ lead, user: await actor(access.user) });
  return NextResponse.json({ ai_hold_until: out.until });
}

export async function DELETE(req, { params }) {
  const access = await requireLeadAccess(req, params);
  if (access.error) return access.error;
  const out = await releaseAiHold({ leadId: access.leadId, reason: "started by staff", user: await actor(access.user) });
  return NextResponse.json({ released: out.released });
}
