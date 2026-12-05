import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { aiServiceError, callAiService, jsonError, requireDealerSession, staffName } from "../../_lib/dealerAi";

const OUTCOMES = ["connected", "no_answer", "voicemail", "wrong_number", "other"];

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
  if (!OUTCOMES.includes(body?.outcome)) return jsonError("Pick how the call went", 400);
  const result = await callAiService("/v1/call-tasks/log-call", { method: "POST", body: {
    dealer_id: session.dealerId, lead_id: String(body.lead_id), outcome: body.outcome,
    note: String(body.note || "").slice(0, 1000) || null, phone: body.phone || null, by: await staffName(session.user) } });
  if (!result.ok) return aiServiceError(result, "The call could not be recorded.");
  return NextResponse.json(result.body);
}
