import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { callTaskResolution } from "@lib/ai/aiCallOutcome.js";
import { markWrongNumber } from "@lib/wrongNumber";
import { logCall } from "@lib/callLog";
import { aiServiceError, callAiService, jsonError, requireDealerSession, staffName } from "../../_lib/dealerAi";

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return jsonError("Body must be JSON", 400);
  }
  const session = await requireDealerSession(req, body?.dealer_id);
  if (session.error) return session.error;
  if (!mongoose.isValidObjectId(String(body?.lead_id || ""))) return jsonError("Invalid lead id", 400);
  const by = await staffName(session.user);
  const built = callTaskResolution({ ...body, action: "complete" }, { dealerId: session.dealerId, by, byId: session.user?._id });
  if (built.error) return jsonError(built.error, built.status);
  const result = await callAiService("/v1/call-tasks/log-call", { method: "POST", body: {
    ...built.body, lead_id: String(body.lead_id), phone: body.phone || null } });
  if (!result.ok) return aiServiceError(result, "The call could not be recorded.");
  await logCall({ leadId: body.lead_id, outcome: body.outcome, leadOutcome: body.lead_outcome, note: body.note, phone: body.phone, user: session.user });
  if (body.outcome === "wrong_number" || body.lead_outcome === "wrong_number") {
    await markWrongNumber({ leadId: body.lead_id, phone: body.phone || null, byName: by }).catch(() => null);
  }
  return NextResponse.json(result.body);
}
